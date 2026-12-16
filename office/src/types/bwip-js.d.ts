declare module 'bwip-js' {
  export function toSVG(options: Record<string, unknown>): string;
  export function toBuffer(options: Record<string, unknown>): Uint8Array;
}
