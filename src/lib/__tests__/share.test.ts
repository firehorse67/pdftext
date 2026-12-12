import { describe, expect, it, vi } from 'vitest';
import { triggerBlobDownload } from '../pdfThumbnails';
import { canShareFiles, shareFiles, shareTypeOf, type ShareableFile } from '../share';

type Share = (data: ShareData) => Promise<void>;
type Download = typeof triggerBlobDownload;

const pdf: ShareableFile = { bytes: new Uint8Array([37, 80, 68, 70]), fileName: 'report.pdf' };
const notes: ShareableFile = {
  bytes: () => new TextEncoder().encode('# Notes'),
  fileName: 'report-notes.md',
  mimeType: 'text/markdown;charset=utf-8',
};

/** A stand-in for a browser that shares PDFs and plain text, like Chrome on Android. */
function androidLike(share = vi.fn<Share>(async () => undefined)) {
  const allowed = new Set(['application/pdf', 'text/plain', 'image/png', 'image/jpeg']);
  return {
    share,
    canShare: vi.fn<(data: ShareData) => boolean>(({ files = [] }) =>
      files.every((file) => allowed.has(file.type)),
    ),
  };
}

describe('shareTypeOf', () => {
  it('shares all text as plain text, and keeps other types', () => {
    expect(shareTypeOf('text/markdown;charset=utf-8')).toBe('text/plain');
    expect(shareTypeOf('text/plain;charset=utf-8')).toBe('text/plain');
    expect(shareTypeOf('image/png')).toBe('image/png');
    expect(shareTypeOf()).toBe('application/pdf');
  });
});

describe('canShareFiles', () => {
  it('is false where the browser has no file sharing, or for nothing to share', () => {
    expect(canShareFiles([pdf], undefined)).toBe(false);
    expect(canShareFiles([pdf], {} as Navigator)).toBe(false);
    expect(canShareFiles([], androidLike())).toBe(false);
  });

  it('asks the browser about the types, without making the contents', () => {
    const makeContents = vi.fn<() => Uint8Array>(() => new Uint8Array(1));
    const nav = androidLike();
    expect(canShareFiles([pdf, { ...notes, bytes: makeContents }], nav)).toBe(true);
    expect(makeContents).not.toHaveBeenCalled();
    expect(canShareFiles([{ ...pdf, fileName: 'all.zip', mimeType: 'application/zip' }], nav)).toBe(
      false,
    );
  });

  it('is false if the browser throws', () => {
    const nav = {
      canShare: () => {
        throw new TypeError('bad');
      },
      share: vi.fn<Share>(),
    };
    expect(canShareFiles([pdf], nav)).toBe(false);
  });
});

describe('shareFiles', () => {
  it('shares files with their names, contents and share types', async () => {
    const nav = androidLike();
    expect(await shareFiles([pdf, notes], nav)).toBe('shared');
    const [{ files }] = nav.share.mock.calls[0] as unknown as [ShareData];
    expect(files!.map((file) => [file.name, file.type])).toEqual([
      ['report.pdf', 'application/pdf'],
      ['report-notes.md', 'text/plain'],
    ]);
    expect(await files![1].text()).toBe('# Notes');
  });

  it('does nothing more when the share sheet is closed', async () => {
    const download = vi.fn<Download>();
    const nav = androidLike(
      vi.fn<Share>(async () => {
        throw new DOMException('Share canceled', 'AbortError');
      }),
    );
    expect(await shareFiles([pdf], nav, download)).toBe('cancelled');
    expect(download).not.toHaveBeenCalled();
  });

  it('downloads the files instead if sharing fails', async () => {
    const download = vi.fn<Download>();
    const nav = androidLike(
      vi.fn<Share>(async () => {
        throw new DOMException('Needs a tap', 'NotAllowedError');
      }),
    );
    expect(await shareFiles([pdf, notes], nav, download)).toBe('downloaded');
    expect(
      download.mock.calls.map(([bytes, name, type]) => [Array.from(bytes), name, type]),
    ).toEqual([
      [[37, 80, 68, 70], 'report.pdf', undefined],
      [
        Array.from(new TextEncoder().encode('# Notes')),
        'report-notes.md',
        'text/markdown;charset=utf-8',
      ],
    ]);
  });
});
