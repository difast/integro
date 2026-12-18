import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { csvCell, mappedRow, readFile, suggestMapping } from "@/lib/tek/files";
import { economics, normalize } from "@/lib/tek/model";
import { collect, parseAnnouncement, type Source } from "@/lib/tek/sources";
import { tekConnection } from "@/lib/tek/db";

describe("модуль ТЭК", () => {
  it("использует общую базу по умолчанию и сохраняет явно заданное отдельное подключение", () => {
    const DATABASE_URL="postgres://owner:secret@db/integro";
    expect(tekConnection({})).toBeNull();
    expect(tekConnection({DATABASE_URL,DATABASE_SSL:"true"})).toMatchObject({database:"integro",user:"owner",ssl:{rejectUnauthorized:true}});
    expect(tekConnection({DATABASE_URL,TEK_DATABASE_URL:"postgres://tek:secret@alias/integro"})).toMatchObject({database:"integro",user:"tek"});
    expect(tekConnection({DATABASE_URL,TEK_DATABASE_URL:"postgres://tek:secret@db/tek"})).toMatchObject({database:"tek",user:"tek"});
  });
  it("выделяет отрасль и классы транспорта, сохраняет неизвестные поля пустыми", () => {
    expect(normalize("customers",{name:"  ООО   Производитель ",okved:"23.11",revenue:"нет данных",phones:"8 (495) 000-01-02",contact:"неподтверждённый"}))
      .toMatchObject({name:"ООО Производитель",data:{industry:"building",phones:"+74950000102"}});
    expect(normalize("customers",{name:"Организация",contact:"нет основания"}).data.contact).toBeUndefined();
    expect(normalize("carriers",{name:"АТП",tons:"20",bodies:"Тент, рефрижератор"}).data.fleet).toBe("tilt20,reefer20");
  });
  it("извлекает только распознанные поля открытого объявления", () => {
    const parsed=parseAnnouncement("Груз: перевозка\nМаршрут: Москва → Тверь\nПогрузка: 2026-12-22\n20 т\nСтавка: 70 000 ₽\nКоллега: +79999999999");
    expect(parsed).toMatchObject({kind:"loads",raw:{from:"Москва",to:"Тверь",pickup:"2026-12-22",tons:"20",rate:"70 000"}});
    expect(JSON.stringify(parsed)).not.toContain("79999999999");
    expect(parseAnnouncement("Разговор о погоде")).toBeNull();
  });
  it("читает только разрешённые публичные каналы отдельного бота и сохраняет курсор", async () => {
    vi.stubEnv("TEK_TELEGRAM_BOT_TOKEN", "123456789:test_telegram_token_12345");
    const source: Source = {
      id: "test", code: "telegram", label: "Telegram", adapter: "telegram", interval_minutes: 10,
      enabled: false, next_run: new Date(), cursor: "7", failures: 0, channels: ["allowed_channel"],
    };
    const post = { message_id: 55, date: 1767000000, text: "Груз: тест\nМосква → Тверь\n20 т" };
    const fetchStub = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({
      ok: true, result: [
        { update_id: 7, channel_post: { ...post, chat: { type: "channel", username: "allowed_channel" } } },
        { update_id: 8, channel_post: { ...post, chat: { type: "channel", username: "unlisted_channel" } } },
        { update_id: 9, message: { ...post, chat: { type: "private" } } },
      ],
    })));
    try {
      const batch = await collect(source);
      expect(batch.cursor).toBe("10");
      expect(batch.rows).toEqual([expect.objectContaining({ kind: "loads", url: "https://t.me/allowed_channel/55" })]);
      expect(String(fetchStub.mock.calls[0]?.[0])).toContain("offset=7");
    } finally {
      fetchStub.mockRestore();
      vi.unstubAllEnvs();
    }
  });
  it("считает наценку, маржу и оборотный капитал отдельно", () => {
    expect(economics(59500,70000,25000,30,10)).toMatchObject({profit:10500,margin:15,capital:34500,gap:true,loss:false});
    expect(economics(59500,70000,25000,30,10).markup).toBeCloseTo(17.647,3);
    expect(economics(50000,45000,0,10,30)).toMatchObject({profit:-5000,gap:false,loss:true});
    expect(economics(0,0,0,0,0)).toMatchObject({markup:null,margin:null});
  });
  it("сопоставляет CSV и JSON, экранирует формулы при выгрузке", async () => {
    const csv=await readFile(new File(['\uFEFFНазвание;ИНН\r\n"Фирма; 1";1234567890\r\n'],'test.csv'));
    expect(mappedRow("customers",csv.rows[0]!,suggestMapping("customers",csv.headers))).toMatchObject({name:"Фирма; 1",inn:"1234567890"});
    const json=await readFile(new File(['[{"name":"Компания","inn":"1234567890"}]'],'test.json'));
    expect(json.rows[0]).toEqual(["Компания","1234567890"]);
    expect(csvCell("=HYPERLINK()")).toBe('"\'=HYPERLINK()"');
  });
  it("читает первый лист XLSX и пропускает формулы", async () => {
    const zip=new JSZip();
    zip.file("xl/workbook.xml",'<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>');
    zip.file("xl/_rels/workbook.xml.rels",'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
    zip.file("xl/sharedStrings.xml",'<sst><si><t>Название</t></si><si><t>ООО &amp; ИП</t></si></sst>');
    zip.file("xl/worksheets/sheet1.xml",'<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Сумма</t></is></c></row><row><c r="A2" t="s"><v>1</v></c><c r="B2"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>');
    const bytes=await zip.generateAsync({type:"arraybuffer"});
    expect(await readFile(new File([bytes],"list.xlsx"))).toEqual({headers:["Название","Сумма"],rows:[["ООО & ИП",""]]});
  });
});
