import { boolean, int, json, mysqlTable, timestamp, uniqueIndex, index, varchar } from 'drizzle-orm/mysql-core';
import type { RecordData, RecordKind } from '../shared/akw';

export const akwRecords = mysqlTable('akw_records', {
  id: varchar('id',{length:36}).primaryKey(),
  kind: varchar('kind',{length:32}).$type<RecordKind>().notNull(),
  affairId: varchar('affairId',{length:36}),
  reference: varchar('reference',{length:100}).notNull(),
  data: json('data').$type<RecordData>().notNull(),
  version: int('version').notNull().default(1),
  archived: boolean('archived').notNull().default(false),
  createdBy: int('createdBy').notNull(),
  updatedBy: int('updatedBy').notNull(),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, table=>[uniqueIndex('akw_kind_reference').on(table.kind,table.reference),index('akw_affair_idx').on(table.affairId),index('akw_kind_idx').on(table.kind)]);

export const akwAudit = mysqlTable('akw_audit', {
  id:int('id').autoincrement().primaryKey(),
  actorId:int('actorId').notNull(),
  actorName:varchar('actorName',{length:150}).notNull(),
  action:varchar('action',{length:64}).notNull(),
  kind:varchar('kind',{length:32}).notNull(),
  reference:varchar('reference',{length:100}).notNull(),
  recordId:varchar('recordId',{length:36}).notNull(),
  affairId:varchar('affairId',{length:36}),
  beforeData:json('beforeData').$type<RecordData>(),
  afterData:json('afterData').$type<RecordData>(),
  createdAt:timestamp('createdAt').defaultNow().notNull(),
},table=>[index('akw_audit_affair').on(table.affairId)]);
