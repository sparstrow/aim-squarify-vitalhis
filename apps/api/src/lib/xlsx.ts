import type { FastifyReply } from 'fastify';
import writeXlsxFile, { type Cell, type Row } from 'write-excel-file/node';
import { clinicDateTimeParts, clinicToday } from './clinic-time.ts';

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface XlsxColumn<T> {
  header: string;
  width: number;
  cell: (row: T) => Cell;
}

export interface BuiltXlsxSheet {
  sheet: string;
  data: Row[];
  columns: { width: number }[];
  stickyRowsCount: number;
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

/**
 * Date-time cell holding the clinic-local timestamp in `timeZone` as an Excel date serial
 * (sortable/filterable in Excel). Empty when null/undefined.
 */
export function dateTimeCell(value: Date | null | undefined, timeZone: string, format = 'yyyy-mm-dd hh:mm'): Cell {
  if (!value) return null;
  const p = clinicDateTimeParts(timeZone, value);
  return { type: Date, value: new Date(`${p.date}T${p.hour}:${p.minute}:${p.second}Z`), format };
}

/** Real Excel number cell, with an optional number format (e.g. '0.0'). Empty when null/undefined. */
export function numberCell(value: number | null | undefined, format?: string): Cell {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return format ? { type: Number, value, format } : { type: Number, value };
}

/** Currency cell in dollars from integer cents. Empty when null/undefined. */
export function moneyCell(cents: number | null | undefined, currency?: string | null): Cell {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return null;
  const code = currency?.toUpperCase() ?? null;
  const format = !code || code === 'CAD' || code === 'USD' ? '$#,##0.00' : /^[A-Z]{3}$/.test(code) ? `#,##0.00 "${code}"` : '#,##0.00';
  return numberCell(cents / 100, format);
}

/** Prepare one sheet with a bold, frozen header row and explicit column widths. */
export function makeSheet<T>(sheet: string, columns: readonly XlsxColumn<T>[], rows: readonly T[]): BuiltXlsxSheet {
  const headerRow: Row = columns.map((col) => ({
    type: String,
    value: col.header,
    fontWeight: 'bold',
  }));
  const dataRows: Row[] = rows.map((row) => columns.map((col) => col.cell(row)));
  return {
    sheet,
    data: [headerRow, ...dataRows],
    columns: columns.map((col) => ({ width: col.width })),
    stickyRowsCount: 1,
  };
}

/** Build a single-sheet .xlsx buffer with a bold, frozen header row and explicit column widths. */
export async function buildWorkbook<T>(sheet: string, columns: readonly XlsxColumn<T>[], rows: readonly T[]): Promise<Buffer> {
  const built = makeSheet(sheet, columns, rows);
  return writeXlsxFile(built.data, {
    sheet: built.sheet,
    columns: built.columns,
    stickyRowsCount: built.stickyRowsCount,
  }).toBuffer();
}

/** Build a multi-sheet .xlsx buffer, each sheet with a bold, frozen header row and explicit widths. */
export async function buildMultiSheetWorkbook(sheets: readonly BuiltXlsxSheet[]): Promise<Buffer> {
  return writeXlsxFile([...sheets]).toBuffer();
}

export function sendXlsx(reply: FastifyReply, filename: string, buffer: Buffer) {
  return reply
    .header('content-type', XLSX_CONTENT_TYPE)
    .header('content-disposition', `attachment; filename="${filename}"`)
    .header('cache-control', 'no-store')
    .send(buffer);
}
