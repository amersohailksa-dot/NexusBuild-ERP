declare module 'upng-js' {
  export interface DecodedPng {
    width: number;
    height: number;
    depth: number;
    ctype: number;
    frames: unknown[];
    tabs: Record<string, unknown>;
    data: Uint8Array;
  }
  export function decode(buff: ArrayBuffer | Uint8Array): DecodedPng;
  export function toRGBA8(img: DecodedPng): ArrayBuffer[];
  export function encode(
    imgs: ArrayBuffer[],
    w: number,
    h: number,
    cnum?: number,
    dels?: number[]
  ): ArrayBuffer;
}
