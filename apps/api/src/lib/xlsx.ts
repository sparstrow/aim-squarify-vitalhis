import type { FastifyReply } from 'fastify';
import writeXlsxFile, { type Cell, type Row } from 'write-excel-file/node';
import { clinicToday } from './clinic-time.ts';

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface XlsxColumn<T> {
  header: string;
  width: number;
  cell: (row: T) => Cell;
}

/**
 * Text cell explicitly typed as String so values starting with =, +, - or @ are stored as shared
 * strings and never evaluated as formulas. Empty or missing text becomes an empty cell.
 */
export function textCell(value: string | null | undefined): Cell {
  if (value === null || value === undefined || value === '') return null;
  return { type: String, value };
}

/**
 * Date cell holding the clinic-local calendar day (YYYY-MM-DD in `timeZone`) as an Excel date
 * serial with format `yyyy-mm-dd`. Empty when null/undefined.
 */
export function dateCell(value: Date | null | undefined, timeZone: string): Cell {
  if (!value) return null;
  const localDay = clinicToday(timeZone, value);
  return { type: Date, value: new Date(`${localDay}T00:00:00Z`), format: 'yyyy-mm-dd' };
}

/** Real Excel number cell, with an optional number format (e.g. '0.0'). Empty when null/undefined. */
export function numberCell(value: number | null | undefined, format?: string): Cell {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return format ? { type: Number, value, format } : { type: Number, value };
}

/** Build a single-sheet .xlsx buffer with a bold, frozen header row and explicit column widths. */
export async function buildWorkbook<T>(sheet: string, columns: readonly XlsxColumn<T>[], rows: readonly T[]): Promise<Buffer> {
  const headerRow: Row = columns.map((col) => ({
    type: String,
    value: col.header,
    fontWeight: 'bold',
  }));
  const dataRows: Row[] = rows.map((row) => columns.map((col) => col.cell(row)));
  return writeXlsxFile([headerRow, ...dataRows], {
    sheet,
    columns: columns.map((col) => ({ width: col.width })),
    stickyRowsCount: 1,
  }).toBuffer();
}

export function sendXlsx(reply: FastifyReply, filename: string, buffer: Buffer) {
  return reply
    .header('content-type', XLSX_CONTENT_TYPE)
    .header('content-disposition', `attachment; filename="${filename}"`)
    .header('cache-control', 'no-store')
    .send(buffer);
}
