// Public videos are available independently of the optional hosted image gallery.
export { LocalExamples } from "./home-local-examples";
export const hasPictureGallery = false;
export type PictureOrder = "recommended" | "hot" | "new";
export type GalleryPicture = {
  id: string;
  title: string;
  prompt: string;
  author: string;
  likes: number;
  url: string;
  previewUrl?: string;
  referenceCount?: number;
  featured: boolean;
  frameCount: number;
  sheetOnly?: boolean;
  ratio?: string;
};

export function useGalleryPictures(_order: PictureOrder, _limit: number, _enabled: boolean) {
  return {
    pictures: [] as GalleryPicture[],
    loading: false,
    error: false,
    broken: false,
    hasMore: false,
    loadMore() {},
    retry() {},
    reject(_id: string) {},
  };
}

export function GalleryPicturePreview(_props: {
  picture: GalleryPicture;
  pictures: GalleryPicture[];
  select: (picture: GalleryPicture) => void;
  onFill: (prompt: string) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  return null;
}

/** Uploaded picture deep links belong to the optional picture gallery. */
export function LinkedPicture(_props: {
  link: { id: string; page: number; frame: number };
  pictures: GalleryPicture[];
  onClose: () => void;
  onFill: (value: string) => void;
  onChanged: () => void;
}) {
  return null;
}
