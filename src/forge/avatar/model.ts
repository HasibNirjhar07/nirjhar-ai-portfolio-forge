export type Palette = { key: string; rimA: string; rimB: string; stone: string; stoneTrim: string; web: string };

/** Higher detail for desktop (~3 MB), a ~1 MB version for phones and tablets. */
export const modelUrl = (lite: boolean) => `/models/spiderman-${lite ? "lo" : "hi"}.glb`;
