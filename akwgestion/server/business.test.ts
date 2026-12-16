import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { computeSummary, computeMetrics, commissionAmount, documentValues } from '../shared/calculations';
import { validateRecordData } from './recordValidation';
import type { AkwRecord, RecordData, RecordKind } from '../shared/akw';
const date=new Date('2026-10-27T12:00:00Z');
function record(kind:RecordKind,data:RecordData,affairId:string|null=null):AkwRecord{return {id:randomUUID(),kind,reference:'UNIT-'+kind,affairId,data,version:1,archived:false,createdBy:1,updatedBy:1,createdAt:date,updatedAt:date};}

describe('AKW — calculs métier isolés, sans écriture en base',()=>{
 it('distingue le CA, les coûts, la commission, les soldes et la trésorerie',()=>{
  const affair=record('affaire',{client:'Unité',subject:'Contrôle technique',activity:'EPI',stage:'Facturé',introducer:true});
  const sale=record('factureClient',{amountHT:1000000,vatRate:20,type:'Facture',deadline:'2026-10-20'},affair.id);
  const purchase=record('factureFournisseur',{amountHT:600000,vatRate:20,nonRecoverableVAT:20000,type:'Facture'},affair.id);
  const fee=record('frais',{cost:20000,amountDue:20000},affair.id);
  const commission=record('commission',{mode:'% marge avant commission',rate:10,approved:36000},affair.id);
  const paid=(nature:string,documentId:string,amount:number)=>record('paiement',{nature,documentId,amount},affair.id);
  const all=[affair,sale,purchase,fee,commission,paid('Client',sale.id,600000),paid('Fournisseur',purchase.id,400000),paid('Frais',fee.id,20000),paid('Commission',commission.id,10000)];
  const s=computeSummary(affair,all,date);
  expect(s).toMatchObject({revenueHT:1000000,costs:640000,marginBefore:360000,commission:36000,marginAfter:324000,clientBalance:600000,supplierBalance:320000,commissionBalance:26000,cashFlow:170000});
  expect(s.alerts.some(v=>v.includes('provisoires'))).toBe(true);
  expect(s.alerts.some(v=>v.includes('facture client en retard'))).toBe(true);
 });
 it('calcule trois modes et jamais de commission proportionnelle négative',()=>{
  expect(commissionAmount({mode:'Fixe',fixed:15000},0,0)).toBe(15000);
  expect(commissionAmount({mode:'% CA HT',rate:10},200000,100000)).toBe(20000);
  expect(commissionAmount({mode:'% marge avant commission',rate:10},200000,100000)).toBe(10000);
  expect(commissionAmount({mode:'% marge avant commission',rate:10},100000,200000)).toBe(0);
  expect(commissionAmount({mode:'% CA HT',rate:10},-100000,0)).toBe(0);
 });
 it('traite les avoirs et les paiements signés dans les soldes',()=>{
  const a=record('affaire',{client:'Unité',subject:'Avoir',activity:'EPI',stage:'Facturé'});
  const inv=record('factureClient',{amountHT:200000,vatRate:20,type:'Facture'},a.id);
  const credit=record('factureClient',{amountHT:50000,vatRate:20,type:'Avoir'},a.id);
  const refund=record('paiement',{nature:'Client',documentId:credit.id,amount:-10000},a.id);
  expect(documentValues(credit)).toMatchObject({signedHT:-50000,ttc:-60000});
  const s=computeSummary(a,[a,inv,credit,refund],date);
  expect(s.revenueHT).toBe(150000);expect(s.received).toBe(-10000);expect(s.clientBalance).toBe(190000);
 });
 it('n’additionne pas les cotations alternatives aux coûts réels',()=>{
  const a=record('affaire',{client:'Unité',subject:'Offres',activity:'EPI',stage:'Chiffrage'});
  const q1=record('cotation',{quantity:2,buyPrice:900000,fees:20000},a.id);
  const q2=record('cotation',{quantity:2,buyPrice:700000,fees:20000},a.id);
  const line=record('chiffrage',{quantity:2,buyPrice:300000,fees:20000,sellPrice:500000},a.id);
  const all=[a,q1,q2,line],s=computeSummary(a,all,date);
  expect(s.costs).toBe(0);expect(s.quoteCost).toBe(620000);expect(s.quoteHT).toBe(1000000);
  expect(computeMetrics([line],all)[0]).toMatchObject({cost:620000,revenue:1000000,margin:380000});
 });
 it('refuse la TVA implicite, les taux incorrects, les champs réservés et les liens dangereux',()=>{
  const valid={party:'Unité',date:'2026-10-27',deadline:'2026-11-01',type:'Facture',amountHT:10000,vatRate:0};
  expect(()=>validateRecordData('factureClient',valid)).not.toThrow();
  expect(()=>validateRecordData('factureClient',{...valid,vatRate:null})).toThrow('obligatoire');
  expect(()=>validateRecordData('factureClient',{...valid,vatRate:101})).toThrow('hors limite');
  expect(()=>validateRecordData('factureClient',{...valid,approved:1})).toThrow('non autorisé');
  expect(()=>validateRecordData('factureClient',{...valid,attachment:'javascript:alert(1)'})).toThrow();
  expect(()=>validateRecordData('factureClient',{...valid,date:'2026-02-30'})).toThrow('date invalide');
 });
 it('vérifie la TVA non récupérable et les mouvements réels',()=>{
  const valid={party:'Unité',date:'2026-10-27',deadline:'2026-11-01',type:'Facture',amountHT:10000,vatRate:20,nonRecoverableVAT:2001};
  expect(()=>validateRecordData('factureFournisseur',valid)).toThrow('ne peut pas dépasser');
  expect(()=>validateRecordData('paiement',{date:'2099-01-01',nature:'Client',documentId:randomUUID(),party:'Unité',amount:1,method:'Virement',transaction:'Unité'})).toThrow('date future');
 });
});
