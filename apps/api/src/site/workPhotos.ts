/**
 * The photos of our own work in public/images/work/. Each comes as four
 * files: name.webp and name.jpg at full size, name-800.webp and name-800.jpg
 * at 800px on the long edge. The sizes here are the files' own, so a page can
 * give the browser width and height before the photo arrives (no layout
 * shift) and a srcset it can choose from. The test holds them to the files.
 *
 * A case study (Admin > Site content > Recent work) names one by its key.
 */
export interface WorkPhoto {
  /** Full-size file, in pixels. */
  width: number;
  height: number;
  /** The -800 file's width. */
  smallWidth: number;
}

export const WORK_PHOTOS: Record<string, WorkPhoto> = {
  'trade-show-team': { width: 1152, height: 855, smallWidth: 800 },
  'trade-show-crew': { width: 1536, height: 1152, smallWidth: 800 },
  'halloween-zombie': { width: 916, height: 1152, smallWidth: 636 },
  'private-party-waiter': { width: 709, height: 946, smallWidth: 600 },
  'garden-dinner-table': { width: 960, height: 1280, smallWidth: 600 },
  'garden-long-tables': { width: 960, height: 1280, smallWidth: 600 },
  'stand-host': { width: 1152, height: 1100, smallWidth: 800 },
  'corporate-reception': { width: 1130, height: 740, smallWidth: 800 },
  'halloween-makeup-artist': { width: 1220, height: 1152, smallWidth: 800 },
  'trade-show-host': { width: 1000, height: 1072, smallWidth: 746 },
  'bartender-shaker': { width: 929, height: 1040, smallWidth: 715 },
  'garden-bar': { width: 1290, height: 726, smallWidth: 800 },
  'cocktail-prep': { width: 1290, height: 968, smallWidth: 800 },
};

export interface WorkPhotoSources {
  src: string;
  webpSrcset: string;
  jpgSrcset: string;
  width: number;
  height: number;
}

/** The <picture> sources for a photo, or null for a name with no files. */
export function workPhoto(name: string | null | undefined): WorkPhotoSources | null {
  const photo = name ? WORK_PHOTOS[name] : undefined;
  if (!name || !photo) return null;
  const base = `/images/work/${name}`;
  return {
    src: `${base}-800.jpg`,
    webpSrcset: `${base}-800.webp ${photo.smallWidth}w, ${base}.webp ${photo.width}w`,
    jpgSrcset: `${base}-800.jpg ${photo.smallWidth}w, ${base}.jpg ${photo.width}w`,
    width: photo.width,
    height: photo.height,
  };
}
