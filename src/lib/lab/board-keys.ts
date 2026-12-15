/** Shared by the HDL runtime, toolbar and the physical keys on the 3D models. */
export const boardKeys = ['S1', 'S2', 'S3', 'S4', 'S5'] as const;
export type BoardKey = (typeof boardKeys)[number];
