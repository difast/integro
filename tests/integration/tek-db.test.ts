import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import osmMoscow from "../../data/tek/osm-moscow.json";
import { closePool, ensureSchema } from "@/lib/db";
import { closeTekPool, ensureTekSchema, tekQuery, tekTransaction } from "@/lib/tek/db";
import { applyImport, previewImport, stage, undoImport } from "@/lib/tek/imports";
import { controlSource, jobList, runWorker, sourceList } from "@/lib/tek/jobs";
import { today } from "@/lib/tek/model";
import { dashboard, saveTrip, settings } from "@/lib/tek/report";
import { lockRecords, maintainRecords, matches, record, refreshMatches, reviewRecord, saveRecord } from "@/lib/tek/repository";

const useSharedTestDb = () => {
  vi.stubEnv("DATABASE_URL",process.env.TEST_TEK_DATABASE_URL);
  vi.stubEnv("TEK_DATABASE_URL",undefined);
};

describe.skipIf(!process.env.TEST_TEK_DATABASE_URL)("схема ТЭК в общей базе", () => {
  beforeAll(async () => {
    useSharedTestDb();
    await ensureSchema();
    await ensureTekSchema();
  });
  beforeEach(useSharedTestDb);
  afterAll(async () => {
    await closeTekPool();
    await closePool();
    vi.unstubAllEnvs();
  });

  it("загружает открытый снимок по частям при старте и сохраняет происхождение", async () => {
    const original=osmMoscow.rows.find(row=>row.kind==="carriers" && row.data.city==="Москва")!;
    const existing=await saveRecord("carriers",{
      name:original.data.name, city:"Москва", website:original.data.website ?? "",
      inn:"4567890124",notes:"Примечание CRM",
    },"primary");
    await reviewRecord(existing,1,"confirm","primary");
    const parts=Math.ceil(osmMoscow.rows.length/200);
    for (let index=0; index<parts; index++) {
      expect(await runWorker()).toMatchObject({job:true,errors:0});
    }
    expect(await runWorker()).toEqual({job:false});
    const summary=await tekQuery<{kind:string;total:number}>(`SELECT kind,count(*)::int AS total FROM tek.records
      WHERE state='review' GROUP BY kind ORDER BY kind`);
    expect(summary.map(row=>row.kind)).toEqual(["carriers","customers"]);
    expect(summary.every(row=>row.total>100)).toBe(true);
    const [provenance]=await tekQuery<{total:number}>(`SELECT count(*)::int AS total FROM tek.origins
      WHERE source='osm_moscow' AND url LIKE 'https://www.openstreetmap.org/%'`);
    expect(provenance?.total).toBe(summary.reduce((sum,row)=>sum+row.total,0));
    const jobs=await jobList((await sourceList()).find(row=>row.code==="osm_moscow")!.id);
    expect(jobs.reduce((sum,job)=>sum+job.inserted,0)).toBe(provenance?.total);
    expect(jobs.reduce((sum,job)=>sum+job.inserted+job.duplicates,0)).toBe(osmMoscow.rows.length);
    expect((await record(existing,"carriers"))?.row).toMatchObject({state:"current",conflict:false,data:{notes:"Примечание CRM"}});
    expect((await sourceList()).find(row=>row.code==="osm_moscow")).toMatchObject({cursor:osmMoscow.date,enabled:false});
  },30000);

  it("импортирует в отдельную схему, оставляя таблицы Интегро доступными", async () => {
    expect(await tekQuery("SELECT to_regclass('public.requests')::text AS integro,to_regclass('tek.records')::text AS tek"))
      .toEqual([{integro:"requests",tek:"tek.records"}]);
    const batch=await stage("customers","catalog","primary",{
      headers:["Название","ИНН","Сайт"],rows:[["Поставщик","1234567890",""],["Дубль","1234567890",""],["Завод","0987654321",""]],
    });
    const mapping={name:0,inn:1,website:2};
    expect((await previewImport(batch,"primary",mapping)).map(row=>row.status)).toEqual(["Будет добавлена","Возможный дубль","Будет добавлена"]);
    expect(await applyImport(batch,"primary",mapping)).toMatchObject({inserted:2,duplicates:1,errors:0});
    const [retained]=await tekQuery<{id:string}>("SELECT id FROM tek.records WHERE name='Завод'");
    await reviewRecord(retained!.id,1,"confirm","primary");
    expect(await undoImport(batch,"primary",true)).toMatchObject({undone:1,retained:1});
    expect((await record(retained!.id,"customers"))?.row.state).toBe("current");
    expect(await tekQuery("SELECT count(*)::int AS total FROM public.requests")).toEqual([{total:0}]);
  });

  it("требует ручной проверки перевозчика, подбирает машину и считает фактическую перевозку отдельно", async () => {
    const customer=await saveRecord("customers",{name:"Производство",inn:"1234509876",relationship:"active"},"primary");
    await reviewRecord(customer,1,"confirm","primary");
    const carrier=await saveRecord("carriers",{name:"Автопарк",inn:"4567890123",documents:"checked",counterpartyCheck:"checked",fleet:"tilt20,truck10"},"primary");
    expect((await record(carrier,"carriers"))?.row.verified_at).toBeNull();
    await reviewRecord(carrier,1,"verify","primary");
    expect((await record(carrier,"carriers"))?.row.verified_by).toBe("primary");
    const d=today();
    const load=await saveRecord("loads",{name:"Тестовый груз",from:"Москва",to:"Тверь",pickup:d,tons:"10",volume:"30",body:"tilt",rate:"70000",delay:"30"},"primary");
    const vehicle=await saveRecord("vehicles",{name:"Тестовая машина",from:"Москва",to:"Тверь",available:d,tons:"20",volume:"45",body:"tilt",rate:"59500",delay:"10",carrierId:carrier},"primary");
    await reviewRecord(load,1,"confirm","primary");
    await reviewRecord(vehicle,1,"confirm","primary");
    await tekTransaction(async db=>{ await lockRecords(db); await refreshMatches(db); });
    expect(await matches(load)).toEqual([expect.objectContaining({carrier_id:carrier,vehicle,profit:"10500.00",seen:false})]);
    expect((await dashboard(1,d,d)).actual.gross).toBeNull();
    await saveTrip({id:randomUUID(),customer,carrier,completed:d,revenue:"70000",cost:"59500",others:"5000",note:""},"primary");
    expect((await dashboard(1,d,d)).actual).toMatchObject({trips:1,gross:10500,net:5500,margin:15,verified:1});
    expect(await settings()).toMatchObject({markup:"17.65"});
    await tekQuery("UPDATE tek.records SET expires_at=now()-interval '1 day' WHERE id=$1",[load]);
    await tekTransaction(maintainRecords);
    expect((await record(load,"loads"))?.row.state).toBe("archived");
    expect(await matches(load)).toEqual([]);
  });

  it("исполняет очередь разрешённых лент, пропускает дубли и оставляет запись на проверке", async () => {
    vi.stubEnv("TEK_FEEDS_JSON",JSON.stringify({catalog:"https://example.com/tek-feed"}));
    const source=(await sourceList()).find(item=>item.code==="catalog")!;
    const payload=[{kind:"customers",id:"feed-1",data:{name:"Из ленты",inn:"9987654321",contact:"Личное лицо",relationship:"active"}},
      {kind:"customers",id:"feed-1",data:{name:"Из ленты",inn:"9987654321"}}];
    const fetchStub=vi.spyOn(globalThis,"fetch").mockResolvedValueOnce(new Response(JSON.stringify(payload)));
    try {
      expect(await runWorker()).toMatchObject({inserted:1,duplicates:1,errors:0});
      expect(await jobList(source.id)).toEqual([expect.objectContaining({state:"done",processed:2})]);
      expect((await sourceList()).find(item=>item.id===source.id)?.enabled).toBe(true);
      const [entry]=await tekQuery<{state:string;data:Record<string,string>}>("SELECT state,data FROM tek.records WHERE name='Из ленты'");
      expect(entry?.state).toBe("review");
      expect(entry?.data.contact).toBeUndefined();
      expect(entry?.data.relationship).toBeUndefined();
      await controlSource(source.id,"pause","primary");
      await tekQuery("UPDATE tek.sources SET next_run=now() WHERE id=$1",[source.id]);
      expect(await runWorker()).toEqual({job:false});
      expect(fetchStub).toHaveBeenCalledTimes(1);
    } finally {
      fetchStub.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("учитывает Retry-After и снимает расписание после трёх отказов", async () => {
    vi.stubEnv("TEK_FEEDS_JSON", JSON.stringify({ ati_loads: "https://example.com/loads" }));
    const source = (await sourceList()).find(item => item.code === "ati_loads")!;
    const fetchStub = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response("", {status:429,headers:{"Retry-After":"1800"}}));
    try {
      await controlSource(source.id, "start", "primary");
      for (let attempt = 0; attempt < 3; attempt++) {
        await runWorker();
        const [job] = await jobList(source.id);
        expect(job).toMatchObject({attempts:attempt+1,state:attempt===2?"error":"queued"});
        expect(job!.available_at.getTime()).toBeGreaterThan(Date.now()+1_740_000);
        await tekQuery("UPDATE tek.jobs SET available_at=now() WHERE id=$1", [job!.id]);
      }
      expect((await sourceList()).find(item=>item.id===source.id)).toMatchObject({enabled:false,failures:3});
    } finally {
      fetchStub.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
