import JSZip from "jszip";
import { fields, type Kind } from "./model";

export const MAX_FILE = 800_000;
const maxRows = 1000;
export type Grid = { headers: string[]; rows: string[][] };
const text = (value: unknown) => ["string","number","boolean"].includes(typeof value) ? String(value).slice(0,2000) : "";

function grid(rows: unknown[][]): Grid {
  const [headers, ...values] = rows;
  if (!headers?.length || !values.length || values.length > maxRows || headers.length > 100) throw new Error("Нужен файл с заголовками и 1–1000 строками, до 100 столбцов.");
  return { headers: headers.map(text), rows: values.map(row => headers.map((_,index) => text(row[index]))) };
}

function csv(content: string) {
  const firstLine = content.split(/\r?\n/u,1)[0] ?? "";
  const unquoted = firstLine.replace(/"(?:[^"]|"")*"/gu,"");
  const separator = unquoted.includes("\t") ? "\t" : unquoted.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index=0; index<content.length; index++) {
    const char = content[index];
    if (char === '"') {
      if (quoted && content[index+1] === '"') { value += '"'; index++; }
      else if (quoted || !value) quoted = !quoted;
      else value += char;
    } else if (!quoted && (char === separator || char === "\n" || char === "\r")) {
      row.push(value); value="";
      if (char !== separator) {
        if (row.some(Boolean)) rows.push(row);
        row=[];
        if (char === "\r" && content[index+1] === "\n") index++;
      }
    } else value += char;
  }
  if (quoted) throw new Error("Проверьте кавычки в CSV.");
  if (row.length || value) rows.push([...row,value]);
  return grid(rows);
}

function xmlText(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/giu, (_,entity: string) => {
    if (entity.startsWith("#")) {
      const code = entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2),16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return ({ amp:"&", lt:"<", gt:">", quot:'"', apos:"'" } as Record<string,string>)[entity] ?? "";
  });
}

function validateZip(bytes: Buffer) {
  const end = bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  if (end < 0 || end + 22 > bytes.length) throw new Error("Файл XLSX повреждён.");
  const count = bytes.readUInt16LE(end+10);
  let pos = bytes.readUInt32LE(end+16);
  let size = 0;
  if (count > 200 || bytes.readUInt16LE(end+4) || bytes.readUInt16LE(end+6)) throw new Error("Недопустимая структура XLSX.");
  for (let i=0;i<count;i++) {
    if (pos+46>end || bytes.readUInt32LE(pos)!==0x02014b50) throw new Error("Файл XLSX повреждён.");
    size += bytes.readUInt32LE(pos+24);
    pos += 46+bytes.readUInt16LE(pos+28)+bytes.readUInt16LE(pos+30)+bytes.readUInt16LE(pos+32);
  }
  if (size > 6_000_000 || pos>end) throw new Error("Распакованный XLSX слишком велик.");
}

async function xlsx(bytes: Buffer) {
  validateZip(bytes);
  const zip = await JSZip.loadAsync(bytes);
  const read = async (key: string) => await zip.file(key)?.async("string") ?? "";
  const [workbook, relations, strings] = await Promise.all(["xl/workbook.xml","xl/_rels/workbook.xml.rels","xl/sharedStrings.xml"].map(read));
  const first = /<sheet\b[^>]*\br:id="([^"]+)"/u.exec(workbook ?? "")?.[1];
  const relation = [...(relations ?? "").matchAll(/<Relationship\b[^>]*>/gu)].find(([item]) => /\bId="([^"]+)"/u.exec(item)?.[1] === first);
  const target = /\bTarget="([^"]+)"/u.exec(relation?.[0] ?? "")?.[1];
  const path = target?.startsWith("/") ? target.slice(1) : `xl/${target ?? "worksheets/sheet1.xml"}`;
  if (!/^xl\/worksheets\/[\w.-]+\.xml$/.test(path)) throw new Error("Первый лист XLSX недоступен.");
  const worksheet = await read(path);
  const inline = (body: string) => [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)].map(([,value]) => xmlText(value ?? "")).join("");
  const shared = [...(strings ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gu)].map(([,body]) => inline(body ?? ""));
  const rows = [...worksheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gu)].map(([,body]) => {
    const values: string[] = [];
    for (const [,attrs,content] of (body ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
      const column = /\br="([A-Z]+)\d+"/u.exec(attrs ?? "")?.[1] ?? "";
      const index = column ? [...column].reduce((n, letter) => n*26+letter.charCodeAt(0)-64,0)-1 : values.length;
      if (index >= 100) continue;
      const v = /<v>([\s\S]*?)<\/v>/u.exec(content ?? "")?.[1] ?? "";
      const type = /\bt="([^"]+)"/u.exec(attrs ?? "")?.[1];
      values[index] = /<f(?:\s|>|\/)/u.test(content ?? "") ? "" : type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? inline(content ?? "") : xmlText(v);
    }
    return values;
  }).filter(row => row.some(Boolean));
  return grid(rows);
}

export async function readFile(file: File): Promise<Grid> {
  if (file.size > MAX_FILE || file.size === 0) throw new Error("Выберите непустой файл не больше 800 КБ.");
  if (/\.xlsx$/i.test(file.name)) return xlsx(Buffer.from(await file.arrayBuffer()));
  const bytes = await file.arrayBuffer();
  let content: string;
  try { content = new TextDecoder("utf-8",{ fatal:true }).decode(bytes); }
  catch { content = new TextDecoder("windows-1251").decode(bytes); }
  if (/\.csv$/i.test(file.name)) return csv(content);
  if (/\.json$/i.test(file.name)) {
    let items: unknown;
    try { items = JSON.parse(content); } catch { throw new Error("Проверьте формат JSON."); }
    if (!Array.isArray(items) || items.length > maxRows || items.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
      throw new Error("JSON должен содержать массив объектов, максимум 1000.");
    }
    const headers = [...new Set(items.flatMap(item => Object.keys(item)))];
    if (headers.length > 100) throw new Error("Допускается до 100 столбцов.");
    return grid([headers,...items.map(item => headers.map(key => Object.hasOwn(item,key) ? item[key] : undefined))]);
  }
  throw new Error("Поддерживаются CSV, XLSX и JSON.");
}

export const importFields = (kind: Kind) => [{ key:"name", label:"Название", type:undefined }, ...fields[kind]];

export function suggestMapping(kind: Kind, headers: string[]) {
  const key = (value: string) => value.trim().toLowerCase();
  return Object.fromEntries(importFields(kind).map(field => [field.key,headers.findIndex(header =>
    [key(field.key),key(field.label),...(field.key === "name" ? ["наименование","название организации"] : [])].includes(key(header)))]));
}

export function mappedRow(kind: Kind, row: string[], mapping: Record<string, number>) {
  return Object.fromEntries(importFields(kind).map(field => {
    let value = row[mapping[field.key] ?? -1] ?? "";
    if (field.type === "date" && /^\d{5}$/.test(value)) value = new Date(Date.UTC(1899,11,30)+Number(value)*86400000).toISOString().slice(0,10);
    if ("options" in field && field.options) value = Object.entries(field.options).find(([,label]) => label.toLowerCase() === value.trim().toLowerCase())?.[0] ?? value;
    return [field.key,value];
  }));
}

export function csvCell(value: unknown) {
  let cell = String(value ?? "");
  if (/^\s*[=+\-@\t\r]/u.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"','""') + '"';
}
