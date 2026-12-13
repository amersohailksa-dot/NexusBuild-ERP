import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { unzipSync, zipSync, zlibSync, unzlibSync } from 'fflate';
import UPNG from 'upng-js';
import { DocumentCompressionStatus } from '../types/erp';
import { round2 } from './formatters';

export const MAX_DOC_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB hard upload cap
export const MAX_IMAGE_LONGEST_EDGE = 1920;
export const IMAGE_COMPRESSION_QUALITY = 0.78;
export const PDF_IMAGE_COMPRESSION_QUALITY = 0.75;

export type DetectedFormatKind =
  | 'PDF'
  | 'WORD_DOCX'
  | 'WORD_DOC'
  | 'EXCEL_XLSX'
  | 'EXCEL_XLSM'
  | 'EXCEL_XLS'
  | 'EXCEL_CSV'
  | 'IMAGE_JPEG'
  | 'IMAGE_PNG'
  | 'IMAGE_WEBP'
  | 'IMAGE_GIF'
  | 'IMAGE_BMP';

export type CompressionStage =
  | 'VALIDATING'
  | 'IDENTIFYING'
  | 'COMPRESSING'
  | 'VERIFYING'
  | 'HASHING';

export interface DocumentOptimizationResult {
  originalFileName: string;
  storedFileName: string;
  originalFileType: string;
  storedFileType: string;
  detectedFormat: DetectedFormatKind;
  originalSize: number;
  optimizedSize: number;
  spaceSavedBytes: number;
  compressionPercent: number;
  compressionStatus: DocumentCompressionStatus;
  compressionMethod: string;
  originalSha256: string;
  optimizedSha256: string;
  optimizedBytes: Uint8Array;
  optimizedFile: File;
  isOptimized: boolean;
}

export interface CanvasImageEncoderResult {
  bytes: Uint8Array;
  mimeType: string;
  width: number;
  height: number;
  hadAlpha: boolean;
}

export type EmbeddedJpegRecompressor = (
  rawBytes: Uint8Array,
  sourceMime: string,
  maxDimension: number,
  quality: number
) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>;

const ALLOWED_EXTENSION_MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

const ALLOWED_MIME_SET = new Set<string>([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'text/csv',
  'application/csv',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);

function startsWithBytes(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function findAsciiSignature(bytes: Uint8Array, sig: string, scanLimit = 1024): boolean {
  const limit = Math.min(bytes.length, scanLimit);
  let header = '';
  for (let i = 0; i < limit; i++) {
    header += String.fromCharCode(bytes[i]);
  }
  return header.includes(sig);
}

function replaceFileExtension(fileName: string, newExt: string): string {
  const cleanExt = newExt.replace(/^\./, '').toLowerCase();
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot > 0) {
    return `${fileName.slice(0, lastDot)}.${cleanExt}`;
  }
  return `${fileName}.${cleanExt}`;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Cryptographic SHA-256 hashing is unavailable in this browser environment.');
  }
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const hashBuf = await subtle.digest('SHA-256', ab);
  const hashArr = Array.from(new Uint8Array(hashBuf));
  return hashArr.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function detectDocumentFormat(
  fileName: string,
  browserMime: string,
  bytes: Uint8Array
): { format: DetectedFormatKind; resolvedMime: string } {
  if (bytes.length <= 0) {
    throw new Error(`"${fileName}" is empty (0 bytes). Select a valid non-empty file.`);
  }
  if (bytes.length > MAX_DOC_UPLOAD_BYTES) {
    throw new Error(`"${fileName}" exceeds the 25 MB maximum upload limit.`);
  }

  const ext = (fileName.split('.').pop() || '').trim().toLowerCase();
  const mime = (browserMime || '').trim().toLowerCase();

  const isPdfMagic = findAsciiSignature(bytes, '%PDF-', 1024);
  const isZipMagic = startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]);
  const isOle2Magic = startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const isPngMagic = startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const isJpegMagic = startsWithBytes(bytes, [0xff, 0xd8, 0xff]);
  const isGifMagic = findAsciiSignature(bytes, 'GIF87a', 12) || findAsciiSignature(bytes, 'GIF89a', 12);
  const isBmpMagic = startsWithBytes(bytes, [0x42, 0x4d]);
  const isWebpMagic =
    bytes.length >= 12 &&
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8);

  if (ext === 'pdf' || mime === 'application/pdf') {
    if (!isPdfMagic) {
      throw new Error(`"${fileName}" is not a valid PDF document (missing %PDF header).`);
    }
    return { format: 'PDF', resolvedMime: 'application/pdf' };
  }

  if (ext === 'docx' || mime.includes('wordprocessingml')) {
    if (!isZipMagic) {
      throw new Error(`"${fileName}" is not a valid .docx Word package.`);
    }
    return {
      format: 'WORD_DOCX',
      resolvedMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  if (ext === 'doc' || mime === 'application/msword') {
    if (!isOle2Magic && !isZipMagic) {
      throw new Error(`"${fileName}" is not a valid legacy .doc Word file.`);
    }
    return {
      format: isZipMagic ? 'WORD_DOCX' : 'WORD_DOC',
      resolvedMime: isZipMagic
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/msword',
    };
  }

  if (ext === 'xlsm' || mime.includes('macroenabled')) {
    if (!isZipMagic) {
      throw new Error(`"${fileName}" is not a valid .xlsm Excel workbook.`);
    }
    return {
      format: 'EXCEL_XLSM',
      resolvedMime: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    };
  }

  if (ext === 'xlsx' || mime.includes('spreadsheetml')) {
    if (!isZipMagic) {
      throw new Error(`"${fileName}" is not a valid .xlsx Excel workbook.`);
    }
    return {
      format: 'EXCEL_XLSX',
      resolvedMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  if (ext === 'xls' || mime === 'application/vnd.ms-excel') {
    if (!isOle2Magic && !isZipMagic) {
      throw new Error(`"${fileName}" is not a valid .xls Excel file.`);
    }
    return {
      format: isZipMagic ? 'EXCEL_XLSX' : 'EXCEL_XLS',
      resolvedMime: isZipMagic
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.ms-excel',
    };
  }

  if (ext === 'csv' || mime.includes('csv')) {
    return { format: 'EXCEL_CSV', resolvedMime: 'text/csv' };
  }

  // Image verification (allow magic-byte resolution when extension matches image)
  if (isPngMagic) return { format: 'IMAGE_PNG', resolvedMime: 'image/png' };
  if (isJpegMagic) return { format: 'IMAGE_JPEG', resolvedMime: 'image/jpeg' };
  if (isWebpMagic) return { format: 'IMAGE_WEBP', resolvedMime: 'image/webp' };
  if (isGifMagic) return { format: 'IMAGE_GIF', resolvedMime: 'image/gif' };
  if (isBmpMagic) return { format: 'IMAGE_BMP', resolvedMime: 'image/bmp' };

  if (ALLOWED_EXTENSION_MIME_MAP[ext] || ALLOWED_MIME_SET.has(mime)) {
    throw new Error(`"${fileName}" failed file signature validation and may be corrupted or mislabeled.`);
  }

  throw new Error(
    `Unsupported file format for "${fileName}". Allowed formats: PDF, Word (.doc, .docx), Excel (.xls, .xlsx, .xlsm, .csv), and Images (.jpg, .jpeg, .png, .webp, .gif, .bmp).`
  );
}

function isPdfDigitallySigned(bytes: Uint8Array): boolean {
  // Scan ASCII/Latin-1 safely across chunks without blowing call stack
  const chunkSize = 65536;
  let hasByteRange = false;
  let hasSigDict = false;

  for (let offset = 0; offset < bytes.length; offset += chunkSize - 256) {
    const end = Math.min(bytes.length, offset + chunkSize);
    let str = '';
    for (let i = offset; i < end; i++) {
      const code = bytes[i];
      str += code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    }
    if (str.includes('/ByteRange')) hasByteRange = true;
    if (
      /\/Type\s*\/Sig\b/.test(str) ||
      /\/FT\s*\/Sig\b/.test(str) ||
      /\/SubFilter\s*\/(?:adbe\.pkcs7|ETSI\.CAdES|ETSI\.RFC3161)/.test(str) ||
      /\/DocMDP\b/.test(str)
    ) {
      hasSigDict = true;
    }
    if (hasByteRange && hasSigDict) return true;
  }
  return false;
}

function toArrayBuffer(bytes: Uint8Array | Uint8ClampedArray): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function browserRecompressImage(
  rawBytes: Uint8Array,
  sourceMime: string,
  maxDimension: number,
  quality: number,
  options?: { allowJpegConversionForOpaquePng?: boolean }
): Promise<CanvasImageEncoderResult | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return null;
  }

  const blob = new Blob([toArrayBuffer(rawBytes)], { type: sourceMime });
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const origW = bitmap.width;
    const origH = bitmap.height;
    if (origW <= 0 || origH <= 0) return null;

    const longest = Math.max(origW, origH);
    const scale = longest > maxDimension ? maxDimension / longest : 1;
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const rgba = imgData.data;

    let hadAlpha = false;
    const colorBuckets = new Set<number>();
    const totalPixels = targetW * targetH;
    const sampleStep = Math.max(1, Math.floor(totalPixels / 12000));

    for (let p = 0; p < totalPixels; p += sampleStep) {
      const idx = p * 4;
      if (rgba[idx + 3] < 252) {
        hadAlpha = true;
      }
      if (colorBuckets.size <= 140) {
        const bucket =
          ((rgba[idx] >> 4) << 8) | ((rgba[idx + 1] >> 4) << 4) | (rgba[idx + 2] >> 4);
        colorBuckets.add(bucket);
      }
    }

    // Also do full quick alpha scan if sample didn't catch small transparent corners
    if (!hadAlpha && sourceMime === 'image/png') {
      for (let idx = 3; idx < rgba.length; idx += 16) {
        if (rgba[idx] < 252) {
          hadAlpha = true;
          break;
        }
      }
    }

    const encodeCanvasBlob = (mime: string, q?: number): Promise<Uint8Array | null> =>
      new Promise((resolve) => {
        canvas.toBlob(
          async (outBlob) => {
            if (!outBlob) {
              resolve(null);
              return;
            }
            const buf = await outBlob.arrayBuffer();
            resolve(new Uint8Array(buf));
          },
          mime,
          q
        );
      });

    if (sourceMime === 'image/jpeg') {
      const jpegBytes = await encodeCanvasBlob('image/jpeg', quality);
      if (!jpegBytes) return null;
      return { bytes: jpegBytes, mimeType: 'image/jpeg', width: targetW, height: targetH, hadAlpha: false };
    }

    if (sourceMime === 'image/webp') {
      const webpBytes = await encodeCanvasBlob('image/webp', quality);
      if (!webpBytes) return null;
      return { bytes: webpBytes, mimeType: 'image/webp', width: targetW, height: targetH, hadAlpha };
    }

    if (sourceMime === 'image/png' || sourceMime === 'image/bmp') {
      const rgbaBuffer = toArrayBuffer(rgba);
      const losslessPng = new Uint8Array(UPNG.encode([rgbaBuffer], targetW, targetH, 0));
      const quantizedPng = new Uint8Array(UPNG.encode([rgbaBuffer], targetW, targetH, 256));
      const bestPng = quantizedPng.length > 0 && quantizedPng.length < losslessPng.length ? quantizedPng : losslessPng;

      // Retain PNG whenever transparent or low-color diagram/label art
      if (hadAlpha || colorBuckets.size <= 96 || !options?.allowJpegConversionForOpaquePng) {
        return {
          bytes: bestPng,
          mimeType: 'image/png',
          width: targetW,
          height: targetH,
          hadAlpha,
        };
      }

      // Photographic opaque PNG -> compare JPEG vs quantized PNG; convert if JPEG yields major savings
      const jpegBytes = await encodeCanvasBlob('image/jpeg', quality);
      if (jpegBytes && jpegBytes.length < bestPng.length * 0.7) {
        return {
          bytes: jpegBytes,
          mimeType: 'image/jpeg',
          width: targetW,
          height: targetH,
          hadAlpha: false,
        };
      }

      return {
        bytes: bestPng,
        mimeType: 'image/png',
        width: targetW,
        height: targetH,
        hadAlpha,
      };
    }

    return null;
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

async function defaultEmbeddedJpegRecompressor(
  rawBytes: Uint8Array,
  sourceMime: string,
  maxDimension: number,
  quality: number
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const res = await browserRecompressImage(rawBytes, sourceMime, maxDimension, quality, {
    allowJpegConversionForOpaquePng: false,
  });
  if (!res || res.mimeType !== 'image/jpeg') return null;
  return { bytes: res.bytes, width: res.width, height: res.height };
}

function buildRgbPngFromRawPixels(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 3
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  if (channels === 3) {
    for (let i = 0, j = 0; i < width * height; i++, j += 3) {
      const k = i * 4;
      rgba[k] = pixels[j];
      rgba[k + 1] = pixels[j + 1];
      rgba[k + 2] = pixels[j + 2];
      rgba[k + 3] = 255;
    }
  } else {
    for (let i = 0; i < width * height; i++) {
      const g = pixels[i];
      const k = i * 4;
      rgba[k] = g;
      rgba[k + 1] = g;
      rgba[k + 2] = g;
      rgba[k + 3] = 255;
    }
  }
  return new Uint8Array(UPNG.encode([toArrayBuffer(rgba)], width, height, 0));
}

async function compressPdfBytes(
  originalBytes: Uint8Array,
  jpegRecompressor: EmbeddedJpegRecompressor
): Promise<{
  bytes: Uint8Array;
  status: DocumentCompressionStatus;
  method: string;
}> {
  if (isPdfDigitallySigned(originalBytes)) {
    return {
      bytes: originalBytes,
      status: 'SKIPPED_SIGNED',
      method: 'Digital signature detected — original PDF preserved intact',
    };
  }

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(originalBytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt')) {
      return {
        bytes: originalBytes,
        status: 'SKIPPED_ENCRYPTED',
        method: 'Encrypted PDF — original preserved intact',
      };
    }
    return {
      bytes: originalBytes,
      status: 'FALLBACK_ORIGINAL',
      method: 'Original PDF retained safely (unparseable structure)',
    };
  }

  const originalPageCount = pdfDoc.getPageCount();
  if (originalPageCount <= 0) {
    return {
      bytes: originalBytes,
      status: 'FALLBACK_ORIGINAL',
      method: 'Original PDF retained safely (no readable pages)',
    };
  }

  // Safely prune redundant XMP metadata streams & Adobe PieceInfo while keeping pages, text, tables, annotations
  let prunedMeta = false;
  try {
    const metadataRef = pdfDoc.catalog.get(PDFName.of('Metadata'));
    if (metadataRef) {
      pdfDoc.catalog.delete(PDFName.of('Metadata'));
      prunedMeta = true;
    }
    if (pdfDoc.catalog.get(PDFName.of('PieceInfo'))) {
      pdfDoc.catalog.delete(PDFName.of('PieceInfo'));
      prunedMeta = true;
    }
    for (const page of pdfDoc.getPages()) {
      if (page.node.get(PDFName.of('PieceInfo'))) {
        page.node.delete(PDFName.of('PieceInfo'));
        prunedMeta = true;
      }
      if (page.node.get(PDFName.of('Metadata'))) {
        page.node.delete(PDFName.of('Metadata'));
        prunedMeta = true;
      }
    }
    pdfDoc.setProducer('');
    pdfDoc.setCreator('');
  } catch {
    // Non-fatal metadata pruning error
  }

  let deflatedStreams = 0;
  let recompressedImages = 0;

  try {
    const indirectObjects = pdfDoc.context.enumerateIndirectObjects();
    for (const [ref, obj] of indirectObjects) {
      if (!(obj instanceof PDFRawStream)) continue;
      const dict: PDFDict = obj.dict;
      const subtype = dict.get(PDFName.of('Subtype'));
      const filterObj = dict.get(PDFName.of('Filter'));

      if (subtype === PDFName.of('Image')) {
        // Leave masked, bi-level (1-bit CCITT/JBIG2), indexed, or alpha-channel images untouched
        if (
          dict.get(PDFName.of('ImageMask')) ||
          dict.get(PDFName.of('SMask')) ||
          dict.get(PDFName.of('Mask')) ||
          dict.get(PDFName.of('DecodeParms'))
        ) {
          continue;
        }
        const bpcObj = dict.get(PDFName.of('BitsPerComponent'));
        const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
        if (bpc !== 8) continue;

        const wObj = dict.get(PDFName.of('Width'));
        const hObj = dict.get(PDFName.of('Height'));
        const w = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
        const h = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
        if (w < 64 && h < 64) continue;

        const csObj = dict.get(PDFName.of('ColorSpace'));
        const isRgbOrGray = csObj === PDFName.of('DeviceRGB') || csObj === PDFName.of('DeviceGray');
        if (!isRgbOrGray) continue;

        if (filterObj === PDFName.of('DCTDecode') && obj.contents.length > 24 * 1024) {
          const recompressed = await jpegRecompressor(
            obj.contents,
            'image/jpeg',
            MAX_IMAGE_LONGEST_EDGE,
            PDF_IMAGE_COMPRESSION_QUALITY
          );
          if (recompressed && recompressed.bytes.length < obj.contents.length * 0.9) {
            dict.set(PDFName.of('Width'), PDFNumber.of(recompressed.width));
            dict.set(PDFName.of('Height'), PDFNumber.of(recompressed.height));
            dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
            dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
            dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
            dict.set(PDFName.of('Length'), PDFNumber.of(recompressed.bytes.length));
            pdfDoc.context.assign(ref, PDFRawStream.of(dict, recompressed.bytes));
            recompressedImages += 1;
          }
        } else if (
          (!filterObj || filterObj === PDFName.of('FlateDecode')) &&
          obj.contents.length > 20 * 1024
        ) {
          try {
            const rawPixels = filterObj === PDFName.of('FlateDecode')
              ? unzlibSync(obj.contents)
              : obj.contents;
            const channels: 1 | 3 = csObj === PDFName.of('DeviceGray') ? 1 : 3;
            if (rawPixels.length === w * h * channels) {
              const pngWrap = buildRgbPngFromRawPixels(rawPixels, w, h, channels);
              const jpegResult = await jpegRecompressor(
                pngWrap,
                'image/png',
                MAX_IMAGE_LONGEST_EDGE,
                PDF_IMAGE_COMPRESSION_QUALITY
              );
              if (jpegResult && jpegResult.bytes.length < obj.contents.length * 0.85) {
                dict.set(PDFName.of('Width'), PDFNumber.of(jpegResult.width));
                dict.set(PDFName.of('Height'), PDFNumber.of(jpegResult.height));
                dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
                dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
                dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
                dict.set(PDFName.of('Length'), PDFNumber.of(jpegResult.bytes.length));
                pdfDoc.context.assign(ref, PDFRawStream.of(dict, jpegResult.bytes));
                recompressedImages += 1;
              }
            }
          } catch {
            // Skip malformed image stream safely
          }
        }
        continue;
      }

      // Compress uncompressed content/resource streams with FlateDecode (level 9)
      if (!filterObj && obj.contents.length > 128) {
        try {
          const zipped = zlibSync(obj.contents, { level: 9 });
          if (zipped.length < obj.contents.length * 0.95) {
            dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
            dict.set(PDFName.of('Length'), PDFNumber.of(zipped.length));
            pdfDoc.context.assign(ref, PDFRawStream.of(dict, zipped));
            deflatedStreams += 1;
          }
        } catch {
          // Leave stream untouched on failure
        }
      }
    }
  } catch {
    // Continue to object-stream packing
  }

  try {
    const saved = await pdfDoc.save({
      useObjectStreams: true,
      addDefaultPage: false,
      objectsPerTick: 50,
    });

    if (saved.byteLength >= originalBytes.byteLength) {
      return {
        bytes: originalBytes,
        status: 'ALREADY_OPTIMIZED',
        method: 'PDF already optimized (original is smallest)',
      };
    }

    // Post-compression validation: reload PDF and confirm identical page count
    const verified = await PDFDocument.load(saved, { ignoreEncryption: false });
    if (verified.getPageCount() !== originalPageCount) {
      return {
        bytes: originalBytes,
        status: 'FALLBACK_ORIGINAL',
        method: 'Validation mismatch — original PDF safely retained',
      };
    }

    const parts: string[] = ['PDF Object Streams'];
    if (deflatedStreams > 0) parts.push(`${deflatedStreams} stream(s) Flate-9`);
    if (recompressedImages > 0) parts.push(`${recompressedImages} embedded image(s) optimized`);
    if (prunedMeta) parts.push('metadata pruned');

    return {
      bytes: saved,
      status: 'COMPRESSED',
      method: parts.join(' + '),
    };
  } catch {
    return {
      bytes: originalBytes,
      status: 'FALLBACK_ORIGINAL',
      method: 'PDF save failed — original safely retained',
    };
  }
}

async function compressPngNodeOrBrowser(
  rawBytes: Uint8Array,
  keepPngOnly: boolean
): Promise<CanvasImageEncoderResult | null> {
  // Prefer full browser canvas resize + quality optimization when available
  const browserRes = await browserRecompressImage(
    rawBytes,
    'image/png',
    MAX_IMAGE_LONGEST_EDGE,
    IMAGE_COMPRESSION_QUALITY,
    { allowJpegConversionForOpaquePng: !keepPngOnly }
  );
  if (browserRes) return browserRes;

  // Headless / pure-JS PNG optimization fallback using UPNG
  try {
    const decoded = UPNG.decode(toArrayBuffer(rawBytes));
    const rgbaFrames = UPNG.toRGBA8(decoded);
    if (!rgbaFrames || rgbaFrames.length === 0) return null;
    const rgba = new Uint8Array(rgbaFrames[0]);
    let hadAlpha = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] < 252) {
        hadAlpha = true;
        break;
      }
    }
    const lossless = new Uint8Array(UPNG.encode([rgbaFrames[0]], decoded.width, decoded.height, 0));
    const quantized = new Uint8Array(UPNG.encode([rgbaFrames[0]], decoded.width, decoded.height, 256));
    const best = quantized.length > 0 && quantized.length < lossless.length ? quantized : lossless;
    return {
      bytes: best,
      mimeType: 'image/png',
      width: decoded.width,
      height: decoded.height,
      hadAlpha,
    };
  } catch {
    return null;
  }
}

async function compressOoxmlBytes(
  originalBytes: Uint8Array,
  kind: 'WORD_DOCX' | 'EXCEL_XLSX' | 'EXCEL_XLSM'
): Promise<{
  bytes: Uint8Array;
  status: DocumentCompressionStatus;
  method: string;
}> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(originalBytes);
  } catch {
    return {
      bytes: originalBytes,
      status: 'FALLBACK_ORIGINAL',
      method: 'OOXML archive unparseable — original retained',
    };
  }

  const requiredMarker = kind === 'WORD_DOCX' ? 'word/document.xml' : 'xl/workbook.xml';
  if (!entries['[Content_Types].xml'] || !entries[requiredMarker]) {
    return {
      bytes: originalBytes,
      status: 'FALLBACK_ORIGINAL',
      method: 'Missing core OOXML structure — original retained',
    };
  }

  // Snapshot original non-media XML and VBA binary entries for strict post-compression verification
  const criticalEntries = new Map<string, Uint8Array>();
  for (const [entryName, data] of Object.entries(entries)) {
    if (
      entryName.endsWith('.xml') ||
      entryName.endsWith('.rels') ||
      entryName.toLowerCase().endsWith('vbaproject.bin')
    ) {
      criticalEntries.set(entryName, data);
    }
  }

  let optimizedMediaCount = 0;
  const nextEntries: Record<string, Uint8Array> = {};

  for (const [entryName, data] of Object.entries(entries)) {
    const mediaMatch = entryName.match(/^(?:word|xl)\/media\/.+\.(png|jpe?g|webp|bmp)$/i);
    if (mediaMatch && data.length > 8192) {
      const ext = mediaMatch[1].toLowerCase();
      let candidate: Uint8Array | null = null;

      if (ext === 'png') {
        const res = await compressPngNodeOrBrowser(data, true);
        if (res && res.mimeType === 'image/png') candidate = res.bytes;
      } else if (ext === 'jpg' || ext === 'jpeg') {
        const res = await browserRecompressImage(
          data,
          'image/jpeg',
          MAX_IMAGE_LONGEST_EDGE,
          IMAGE_COMPRESSION_QUALITY,
          { allowJpegConversionForOpaquePng: false }
        );
        if (res && res.mimeType === 'image/jpeg') candidate = res.bytes;
      } else if (ext === 'webp') {
        const res = await browserRecompressImage(
          data,
          'image/webp',
          MAX_IMAGE_LONGEST_EDGE,
          IMAGE_COMPRESSION_QUALITY,
          { allowJpegConversionForOpaquePng: false }
        );
        if (res && res.mimeType === 'image/webp') candidate = res.bytes;
      }

      if (candidate && candidate.length > 0 && candidate.length < data.length * 0.96) {
        nextEntries[entryName] = candidate;
        optimizedMediaCount += 1;
        continue;
      }
    }
    nextEntries[entryName] = data;
  }

  try {
    const repacked = zipSync(nextEntries, { level: 9 });
    if (repacked.byteLength >= originalBytes.byteLength) {
      return {
        bytes: originalBytes,
        status: 'ALREADY_OPTIMIZED',
        method: `${kind === 'WORD_DOCX' ? 'Word' : 'Excel'} package already optimally compressed`,
      };
    }

    // Verify integrity: re-unzip and assert every entry exists and XML/VBA entries match byte-for-byte
    const verified = unzipSync(repacked);
    if (Object.keys(verified).length !== Object.keys(entries).length) {
      return {
        bytes: originalBytes,
        status: 'FALLBACK_ORIGINAL',
        method: 'OOXML entry count verification failed — original retained',
      };
    }

    for (const [critKey, origBytes] of criticalEntries.entries()) {
      const nextBytes = verified[critKey];
      if (!nextBytes || nextBytes.length !== origBytes.length) {
        return {
          bytes: originalBytes,
          status: 'FALLBACK_ORIGINAL',
          method: 'OOXML XML/VBA verification failed — original retained',
        };
      }
      for (let i = 0; i < origBytes.length; i++) {
        if (origBytes[i] !== nextBytes[i]) {
          return {
            bytes: originalBytes,
            status: 'FALLBACK_ORIGINAL',
            method: 'OOXML content integrity mismatch — original retained',
          };
        }
      }
    }

    const label = kind === 'WORD_DOCX' ? 'Word OOXML' : kind === 'EXCEL_XLSM' ? 'Excel Macro Workbook' : 'Excel OOXML';
    return {
      bytes: repacked,
      status: 'COMPRESSED',
      method:
        optimizedMediaCount > 0
          ? `${label} DEFLATE-9 + ${optimizedMediaCount} embedded image(s) optimized`
          : `${label} DEFLATE-9 container optimization`,
    };
  } catch {
    return {
      bytes: originalBytes,
      status: 'FALLBACK_ORIGINAL',
      method: 'OOXML compression fallback — original safely retained',
    };
  }
}

export async function optimizeBufferForStorage(params: {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  onStage?: (stage: CompressionStage, detail: string) => void;
  embeddedJpegRecompressor?: EmbeddedJpegRecompressor;
}): Promise<Omit<DocumentOptimizationResult, 'optimizedFile'>> {
  const {
    fileName,
    mimeType,
    bytes,
    onStage,
    embeddedJpegRecompressor = defaultEmbeddedJpegRecompressor,
  } = params;

  onStage?.('VALIDATING', 'Checking file size and format integrity...');
  const { format, resolvedMime } = detectDocumentFormat(fileName, mimeType, bytes);

  onStage?.('HASHING', 'Computing SHA-256 checksum...');
  const originalSha256 = await computeSha256Hex(bytes);

  onStage?.('COMPRESSING', `Optimizing ${format.replace('_', ' ')}...`);

  let outBytes: Uint8Array = bytes;
  let outMime = resolvedMime;
  let storedFileName = fileName;
  let status: DocumentCompressionStatus = 'PRESERVED_ORIGINAL';
  let method = 'Original format preserved intact';

  if (format === 'IMAGE_JPEG' || format === 'IMAGE_WEBP' || format === 'IMAGE_PNG' || format === 'IMAGE_BMP') {
    const imgRes =
      format === 'IMAGE_PNG'
        ? await compressPngNodeOrBrowser(bytes, false)
        : await browserRecompressImage(
            bytes,
            resolvedMime,
            MAX_IMAGE_LONGEST_EDGE,
            IMAGE_COMPRESSION_QUALITY,
            { allowJpegConversionForOpaquePng: false }
          );

    if (imgRes && imgRes.bytes.length > 0 && imgRes.bytes.length < bytes.length) {
      outBytes = imgRes.bytes;
      outMime = imgRes.mimeType;
      if (outMime === 'image/jpeg' && !/\.(jpe?g)$/i.test(storedFileName)) {
        storedFileName = replaceFileExtension(fileName, 'jpg');
      } else if (outMime === 'image/webp' && !/\.webp$/i.test(storedFileName)) {
        storedFileName = replaceFileExtension(fileName, 'webp');
      } else if (outMime === 'image/png' && !/\.png$/i.test(storedFileName)) {
        storedFileName = replaceFileExtension(fileName, 'png');
      }
      status = 'COMPRESSED';
      method = `Image resized (<= ${MAX_IMAGE_LONGEST_EDGE}px) + ${
        outMime === 'image/jpeg'
          ? `JPEG ${Math.round(IMAGE_COMPRESSION_QUALITY * 100)}%`
          : outMime === 'image/webp'
          ? `WebP ${Math.round(IMAGE_COMPRESSION_QUALITY * 100)}%`
          : imgRes.hadAlpha
          ? 'PNG lossless/palette (alpha preserved)'
          : 'PNG palette optimization'
      } + metadata stripped`;
    } else {
      status = 'ALREADY_OPTIMIZED';
      method = 'Image already at minimum practical size';
    }
  } else if (format === 'IMAGE_GIF') {
    status = 'PRESERVED_ORIGINAL';
    method = 'GIF preserved intact';
  } else if (format === 'PDF') {
    const pdfRes = await compressPdfBytes(bytes, embeddedJpegRecompressor);
    outBytes = pdfRes.bytes;
    status = pdfRes.status;
    method = pdfRes.method;
  } else if (format === 'WORD_DOCX' || format === 'EXCEL_XLSX' || format === 'EXCEL_XLSM') {
    const ooxmlRes = await compressOoxmlBytes(bytes, format);
    outBytes = ooxmlRes.bytes;
    status = ooxmlRes.status;
    method = ooxmlRes.method;
  } else if (format === 'WORD_DOC' || format === 'EXCEL_XLS' || format === 'EXCEL_CSV') {
    status = 'PRESERVED_ORIGINAL';
    method =
      format === 'EXCEL_CSV'
        ? 'CSV text data preserved intact'
        : 'Legacy Office binary (.doc/.xls) preserved for 100% editability';
  }

  onStage?.('VERIFYING', 'Verifying optimized file integrity...');
  // Final safety guard: never store an empty or larger file than original
  if (outBytes.length <= 0 || outBytes.length > bytes.length) {
    outBytes = bytes;
    outMime = resolvedMime;
    storedFileName = fileName;
    status = 'FALLBACK_ORIGINAL';
    method = 'Original file safely retained';
  }

  const originalSize = bytes.length;
  const optimizedSize = outBytes.length;
  const spaceSavedBytes = Math.max(0, originalSize - optimizedSize);
  const compressionPercent =
    originalSize > 0 ? round2((spaceSavedBytes / originalSize) * 100) : 0;
  const optimizedSha256 =
    outBytes === bytes ? originalSha256 : await computeSha256Hex(outBytes);

  return {
    originalFileName: fileName,
    storedFileName,
    originalFileType: resolvedMime,
    storedFileType: outMime,
    detectedFormat: format,
    originalSize,
    optimizedSize,
    spaceSavedBytes,
    compressionPercent,
    compressionStatus: status,
    compressionMethod: method,
    originalSha256,
    optimizedSha256,
    optimizedBytes: outBytes,
    isOptimized: true,
  };
}

export async function optimizeFileForUpload(
  file: File,
  onStage?: (stage: CompressionStage, detail: string) => void
): Promise<DocumentOptimizationResult> {
  if (!file) {
    throw new Error('No file selected.');
  }
  if (file.size <= 0) {
    throw new Error(`"${file.name}" is empty (0 bytes). Select a valid non-empty file.`);
  }
  if (file.size > MAX_DOC_UPLOAD_BYTES) {
    throw new Error(`"${file.name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 25 MB maximum upload limit.`);
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const result = await optimizeBufferForStorage({
    fileName: file.name,
    mimeType: file.type,
    bytes,
    onStage,
  });

  const optimizedFile = new File([toArrayBuffer(result.optimizedBytes)], result.storedFileName, {
    type: result.storedFileType,
    lastModified: file.lastModified,
  });

  return {
    ...result,
    optimizedFile,
  };
}
