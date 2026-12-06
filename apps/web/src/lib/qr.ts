/**
 * 轻量纯前端二维码渲染（QR Code Model 2，Byte 模式，纠错等级 L）。
 *
 * 只覆盖版本 1 ~ 9（最多 230 字节），足够容纳本站接力链接；
 * 不依赖任何第三方库或外链图片接口，直接输出内联 SVG。
 * 数据超长时返回 null，由调用方降级为「复制链接」。
 */

interface QrVersion {
  version: number;
  size: number;
  dataCodewords: number;
  ecCodewords: number;
  /** 每个纠错块的数据码字数（L 级同版本每块长度一致） */
  blockSizes: number[];
}

const QR_VERSIONS: QrVersion[] = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, blockSizes: [19] },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, blockSizes: [34] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, blockSizes: [55] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, blockSizes: [80] },
  { version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, blockSizes: [108] },
  { version: 6, size: 41, dataCodewords: 136, ecCodewords: 18, blockSizes: [68, 68] },
  { version: 7, size: 45, dataCodewords: 156, ecCodewords: 20, blockSizes: [78, 78] },
  { version: 8, size: 49, dataCodewords: 194, ecCodewords: 24, blockSizes: [97, 97] },
  { version: 9, size: 53, dataCodewords: 232, ecCodewords: 30, blockSizes: [116, 116] },
];

const ALIGNMENT_POSITIONS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
};

// —— GF(256) 与 Reed-Solomon ——

const EXP = new Array<number>(512);
const LOG = new Array<number>(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecCount: number): number[] {
  const generator = rsGenerator(ecCount);
  const buffer = [...data, ...new Array<number>(ecCount).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = buffer[i];
    if (factor === 0) continue;
    for (let j = 0; j < generator.length; j++) {
      buffer[i + j] ^= gfMul(generator[j], factor);
    }
  }
  return buffer.slice(data.length);
}

// —— 数据编码 ——

function pushBits(bits: number[], value: number, length: number): void {
  for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function buildCodewords(bytes: number[], version: QrVersion): number[] | null {
  const capacityBits = version.dataCodewords * 8;
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4); // Byte 模式
  pushBits(bits, bytes.length, 8); // 版本 1~9 使用 8 位字符计数
  for (const byte of bytes) pushBits(bits, byte, 8);
  if (bits.length > capacityBits) return null;

  const terminator = Math.min(4, capacityBits - bits.length);
  pushBits(bits, 0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    codewords.push(value);
  }
  let pad = 0xec;
  while (codewords.length < version.dataCodewords) {
    codewords.push(pad);
    pad = pad === 0xec ? 0x11 : 0xec;
  }
  return codewords;
}

function interleave(codewords: number[], version: QrVersion): number[] {
  const dataBlocks: number[][] = [];
  let offset = 0;
  for (const size of version.blockSizes) {
    dataBlocks.push(codewords.slice(offset, offset + size));
    offset += size;
  }
  const ecBlocks = dataBlocks.map((block) => rsEncode(block, version.ecCodewords));

  const result: number[] = [];
  const maxData = Math.max(...version.blockSizes);
  for (let i = 0; i < maxData; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) result.push(block[i]);
    }
  }
  for (let i = 0; i < version.ecCodewords; i++) {
    for (const block of ecBlocks) result.push(block[i]);
  }
  return result;
}

// —— 矩阵绘制 ——

function getBit(value: number, index: number): boolean {
  return ((value >>> index) & 1) === 1;
}

function formatInfoBits(mask: number): number {
  const data = (0b01 << 3) | mask; // 纠错等级 L = 01
  let remainder = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((remainder >>> i) & 1) remainder ^= 0x537 << (i - 10);
  }
  return ((data << 10) | remainder) ^ 0x5412;
}

function versionInfoBits(version: number): number {
  let remainder = version;
  for (let i = 0; i < 12; i++) {
    remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  }
  return (version << 12) | remainder;
}

interface QrMatrix {
  modules: number[][];
  reserved: boolean[][];
  size: number;
}

function createMatrix(size: number): QrMatrix {
  return {
    modules: Array.from({ length: size }, () => new Array<number>(size).fill(0)),
    reserved: Array.from({ length: size }, () => new Array<boolean>(size).fill(false)),
    size,
  };
}

function setFunction(matrix: QrMatrix, row: number, col: number, dark: boolean): void {
  if (row < 0 || col < 0 || row >= matrix.size || col >= matrix.size) return;
  matrix.modules[row][col] = dark ? 1 : 0;
  matrix.reserved[row][col] = true;
}

function placeFinder(matrix: QrMatrix, row: number, col: number): void {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || cc < 0 || rr >= matrix.size || cc >= matrix.size) continue;
      const inPattern =
        r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
        (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      matrix.modules[rr][cc] = inPattern ? 1 : 0;
      matrix.reserved[rr][cc] = true;
    }
  }
}

function placeAlignment(matrix: QrMatrix, version: number): void {
  const positions = ALIGNMENT_POSITIONS[version] ?? [];
  const last = positions.length - 1;
  for (let i = 0; i < positions.length; i++) {
    for (let j = 0; j < positions.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      const centerRow = positions[i];
      const centerCol = positions[j];
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const dark = r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0);
          setFunction(matrix, centerRow + r, centerCol + c, dark);
        }
      }
    }
  }
}

function placeFormat(matrix: QrMatrix, bits: number): void {
  for (let i = 0; i <= 5; i++) setFunction(matrix, i, 8, getBit(bits, i));
  setFunction(matrix, 7, 8, getBit(bits, 6));
  setFunction(matrix, 8, 8, getBit(bits, 7));
  setFunction(matrix, 8, 7, getBit(bits, 8));
  for (let i = 9; i < 15; i++) setFunction(matrix, 8, 14 - i, getBit(bits, i));

  // 第二份格式信息：bit0-7 在顶部横线（第 8 行右侧），bit8-14 在左侧竖线（第 8 列底部）
  for (let i = 0; i < 8; i++) setFunction(matrix, 8, matrix.size - 1 - i, getBit(bits, i));
  for (let i = 8; i < 15; i++) {
    setFunction(matrix, matrix.size - 15 + i, 8, getBit(bits, i));
  }
  setFunction(matrix, matrix.size - 8, 8, true);
}

function placeVersion(matrix: QrMatrix, version: number, bits: number): void {
  for (let i = 0; i < 18; i++) {
    const bit = getBit(bits, i);
    const a = matrix.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunction(matrix, b, a, bit);
    setFunction(matrix, a, b, bit);
  }
}

function placeData(matrix: QrMatrix, codewords: number[], mask: number): void {
  const size = matrix.size;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (matrix.reserved[row][col]) continue;
        const bit =
          bitIndex < totalBits
            ? (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1
            : 0;
        const maskBit = (row + col) % 2 === 0 ? 1 : 0;
        matrix.modules[row][col] = bit ^ (mask === 0 ? maskBit : 0);
        bitIndex++;
      }
    }
  }
}

export function renderQrSvg(
  text: string,
  options: { margin?: number; dark?: string; light?: string } = {}
): string | null {
  if (!text) return null;
  const bytes = Array.from(new TextEncoder().encode(text));
  const version = QR_VERSIONS.find((entry) => bytes.length <= entry.dataCodewords - 2);
  if (!version) return null;

  const codewords = buildCodewords(bytes, version);
  if (!codewords) return null;
  const masked = interleave(codewords, version);

  const matrix = createMatrix(version.size);
  placeFinder(matrix, 0, 0);
  placeFinder(matrix, 0, version.size - 7);
  placeFinder(matrix, version.size - 7, 0);
  for (let i = 8; i < version.size - 8; i++) {
    setFunction(matrix, 6, i, i % 2 === 0);
    setFunction(matrix, i, 6, i % 2 === 0);
  }
  placeAlignment(matrix, version.version);
  placeFormat(matrix, formatInfoBits(0));
  if (version.version >= 7) placeVersion(matrix, version.version, versionInfoBits(version.version));
  placeData(matrix, masked, 0);

  const margin = options.margin ?? 4;
  const dark = options.dark ?? '#111315';
  const light = options.light ?? '#FFFFFF';
  const dimension = version.size + margin * 2;
  let path = '';
  for (let row = 0; row < version.size; row++) {
    for (let col = 0; col < version.size; col++) {
      if (matrix.modules[row][col] === 1) {
        path += `M${col + margin},${row + margin}h1v1h-1z`;
      }
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dimension} ${dimension}" shape-rendering="crispEdges" role="img" aria-label="接力二维码">`,
    `<rect width="${dimension}" height="${dimension}" fill="${light}"/>`,
    `<path d="${path}" fill="${dark}"/>`,
    '</svg>',
  ].join('');
}
