"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { tekRole } from "@/lib/tek/access";
import { tekTransaction } from "@/lib/tek/db";
import { importFields, readFile } from "@/lib/tek/files";
import { applyImport, previewImport, stage, undoImport } from "@/lib/tek/imports";
import { configureSource, controlSource, probeSource } from "@/lib/tek/jobs";
import { fields, isId, isKind, kpis, number, type Data } from "@/lib/tek/model";
import { addHistory, event, reviewRecord, saveRecord } from "@/lib/tek/repository";
import { removeTrip, saveSettings, saveTrip } from "@/lib/tek/report";

export type FormState = { error?: string; message?: string; sample?: Awaited<ReturnType<typeof previewImport>> };
const value = (data: FormData,key: string) => String(data.get(key) ?? "").trim();
const idOf = (data: FormData,key = "id") => {
  const id = value(data,key);
  if (!isId(id)) throw new Error("Запись не найдена.");
  return id;
};
const revisionOf = (data: FormData) => {
  const revision = Number(value(data,"revision"));
  if (!Number.isSafeInteger(revision) || revision<1) throw new Error("Обновите данные формы.");
  return revision;
};
const channelOf = (value: string) => /^(?:https:\/\/t\.me\/|@)?([a-z][a-z0-9_]{4,31})\/?$/iu.exec(value.trim())?.[1]?.toLowerCase();
const ownerCommands = ["delete","verify","sourceConfig","sourceControl","sourceProbe","settings","removeTrip"] as const;
const errorState = (error: unknown) => {
  if (error instanceof Error && !("code" in error) && /[А-Яа-яЁё]/u.test(error.message)) return { error:error.message };
  console.error("[tek] operation failed");
  return { error:"Операция не выполнена. Проверьте данные или подключение базы." };
};

export async function tekAction(command: string, _previous: FormState, form: FormData): Promise<FormState> {
  const role = await tekRole();
  if (!role || (ownerCommands.some(item => item === command) && !role.owner)) return {error:"Недостаточно прав."};
  const actor = role.account;
  let next = "";
  let result: FormState = {message:"Сохранено."};
  try {
    switch (command) {
      case "save": {
        const kind = value(form,"kind");
        if (!isKind(kind)) throw new Error("Выберите реестр.");
        const raw:Data = { name:value(form,"name"), ...Object.fromEntries(fields[kind].map(field => [field.key,value(form,field.key)])) };
        const exists = Boolean(value(form,"id"));
        const id = await saveRecord(kind,raw,actor,exists ? idOf(form) : undefined,exists ? revisionOf(form) : undefined);
        next = `/admin/tek/${kind}?id=${id}`;
        break;
      }
      case "confirm": case "archive": case "favorite": case "verify": case "delete": {
        if ((command === "verify" || command === "delete") && value(form,"confirmed")!=="on") throw new Error("Отметьте подтверждение операции.");
        const kind = await reviewRecord(idOf(form),revisionOf(form),command,actor);
        if (command==="delete") next = `/admin/tek/${kind}`;
        break;
      }
      case "history": {
        const note = value(form,"note").slice(0,1000);
        if (!note) throw new Error("Введите запись взаимодействия.");
        await addHistory(idOf(form),actor,note);
        break;
      }
      case "upload": {
        const kind = value(form,"kind");
        const source = value(form,"source").slice(0,100);
        const file = form.get("file");
        if (!isKind(kind) || !source || !(file instanceof File)) throw new Error("Укажите реестр, источник и файл.");
        const id = await stage(kind,source,actor,await readFile(file));
        next = `/admin/tek/settings?batch=${id}`;
        break;
      }
      case "preview": case "import": {
        const kind = value(form,"kind");
        if (!isKind(kind)) throw new Error("Выберите реестр.");
        const mapping = Object.fromEntries(importFields(kind).map(field=>[field.key,Number(value(form,`map_${field.key}`) || "-1")]));
        if (command==="preview") return {sample:await previewImport(idOf(form),actor,mapping)};
        await applyImport(idOf(form),actor,mapping);
        next = "/admin/tek/settings#import";
        break;
      }
      case "undo": {
        if (value(form,"confirmed")!=="on") throw new Error("Подтвердите отмену импорта.");
        const summary = await undoImport(idOf(form),actor,role.owner);
        result = {message:`Удалено ${summary.undone ?? 0}, сохранено изменённых или связанных ${summary.retained ?? 0}.`};
        break;
      }
      case "sourceConfig": {
        const label=value(form,"label").slice(0,100), code=value(form,"code");
        const lines=value(form,"channels").split(/[\s,;]+/u).filter(Boolean);
        const channels=lines.map(channelOf);
        if (!label || !/^[a-z][a-z0-9_]{1,40}$/.test(code) || lines.length>100 || channels.some(channel=>!channel)) throw new Error("Проверьте код, название и ссылки на публичные каналы.");
        await configureSource({id:value(form,"id")?idOf(form):undefined,code,label,minutes:Number(value(form,"minutes")),channels:[...new Set(channels.filter((item):item is string=>Boolean(item)))]},actor);
        break;
      }
      case "sourceControl": {
        const operation=value(form,"operation");
        if (!["start","pause","stop","run","retry"].includes(operation)) throw new Error("Неизвестная операция.");
        await controlSource(idOf(form),operation,actor);
        result={message:operation==="run" || operation==="retry" ? "Задача поставлена в очередь." : "Расписание обновлено."};
        break;
      }
      case "sourceProbe":
        return {message:await probeSource(idOf(form),actor)};
      case "settings": {
        const targets: Record<string,number[]> = {};
        for (const key of Object.keys(kpis)) {
          const values = [1,2,3].map(phase=>number(value(form,`${key}_${phase}`).replace(",",".")));
          if (values.some(item=>item===null || item<0 || item>1e12)) throw new Error("Заполните числовые цели на три месяца.");
          targets[key] = values as number[];
        }
        await saveSettings(value(form,"started"),number(value(form,"markup").replace(",",".")),targets,actor);
        break;
      }
      case "trip":
        await saveTrip({id:idOf(form),revision:value(form,"revision")?revisionOf(form):undefined,customer:idOf(form,"customer"),
          carrier:value(form,"carrier"),completed:value(form,"completed"),revenue:value(form,"revenue"),cost:value(form,"cost"),
          others:value(form,"others"),note:value(form,"note")},actor);
        break;
      case "removeTrip":
        if (value(form,"confirmed")!=="on") throw new Error("Подтвердите удаление перевозки.");
        await removeTrip(idOf(form),revisionOf(form),actor);
        break;
      case "seen": {
        await tekTransaction(async db => {
          await db.query("UPDATE tek.matches SET seen=true WHERE load=$1 AND vehicle=$2",[idOf(form,"load"),idOf(form,"vehicle")]);
          await event(db,actor,"Совпадение просмотрено");
        });
        break;
      }
      default: return {error:"Неизвестное действие."};
    }
  } catch (error) { return errorState(error); }
  revalidatePath("/admin/tek","layout");
  if (next) redirect(next);
  return result;
}
