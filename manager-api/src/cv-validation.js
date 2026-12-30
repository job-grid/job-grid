const MAX_CV_BYTES = 5 * 1024 * 1024;

const FORMATS = {
  pdf: {
    mime: "application/pdf",
    matches: bytes => bytes.length >= 5 &&
      bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 &&
      bytes[3] === 0x46 && bytes[4] === 0x2d,
  },
  doc: {
    mime: "application/msword",
    matches: bytes => bytes.length >= 8 &&
      [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
        .every((value, index) => bytes[index] === value),
  },
  docx: {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    matches: bytes => bytes.length >= 4 &&
      bytes[0] === 0x50 && bytes[1] === 0x4b &&
      [0x03, 0x05, 0x07].includes(bytes[2]) &&
      [0x04, 0x06, 0x08].includes(bytes[3]),
  },
};

export function validateCvFile({ bytes, filename, contentType }) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > MAX_CV_BYTES) {
    return { ok: false, error: "invalid_cv_size" };
  }
  if (typeof filename !== "string" || typeof contentType !== "string") {
    return { ok: false, error: "invalid_cv_type" };
  }
  const match = /\.([a-z0-9]+)$/i.exec(filename.trim());
  const extension = match?.[1]?.toLowerCase();
  const format = FORMATS[extension];
  if (!format || contentType.toLowerCase() !== format.mime || !format.matches(bytes)) {
    return { ok: false, error: "invalid_cv_type" };
  }
  return { ok: true, extension, contentType: format.mime, size: bytes.length };
}
