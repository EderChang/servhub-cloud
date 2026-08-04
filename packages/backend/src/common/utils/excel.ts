import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import * as XLSX from 'xlsx';

export interface ExcelUploadFile {
  originalname?: string;
  buffer?: Buffer;
}

const XLSX_SIGNATURE = [0x50, 0x4b];
const XLS_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function hasSignature(buffer: Buffer, signature: number[]): boolean {
  return buffer.length >= signature.length && signature.every((byte, index) => buffer[index] === byte);
}

/**
 * 读取 Excel 2007+ 的 .xlsx 和旧版二进制 .xls，并统一返回 ExcelJS 工作簿。
 * ExcelJS 本身只能读取 .xlsx，因此 .xls 先用 SheetJS 转换为内存中的 .xlsx。
 */
export async function loadExcelWorkbook(file: ExcelUploadFile): Promise<Workbook> {
  const fileName = file?.originalname || '上传文件';
  const extension = fileName.toLowerCase().split('.').pop();
  const buffer = file?.buffer;

  if (!buffer || buffer.length === 0) {
    throw new BadRequestException(`文件「${fileName}」为空，请重新选择 Excel 文件。`);
  }
  if (extension !== 'xlsx' && extension !== 'xls') {
    throw new BadRequestException(
      `文件「${fileName}」格式不受支持，请上传 .xlsx 或 .xls 文件。`,
    );
  }

  try {
    if (extension === 'xls') {
      if (!hasSignature(buffer, XLS_SIGNATURE)) {
        throw new Error('旧版 .xls 文件签名无效');
      }
      const legacyWorkbook = XLSX.read(buffer, {
        type: 'buffer',
        cellDates: true,
        cellNF: true,
      });
      const convertedBuffer = XLSX.write(legacyWorkbook, {
        bookType: 'xlsx',
        type: 'buffer',
        cellDates: true,
      }) as Buffer;
      const workbook = new Workbook();
      await workbook.xlsx.load(convertedBuffer as unknown as ArrayBuffer);
      return workbook;
    }

    if (!hasSignature(buffer, XLSX_SIGNATURE)) {
      throw new Error('文件内容不是 ZIP 格式');
    }
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    return workbook;
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error';
    throw new BadRequestException(
      `无法读取文件「${fileName}」。请确认文件未损坏，并使用 Excel 另存为 .xlsx 或 .xls 后重新上传。`,
      { cause: detail },
    );
  }
}
