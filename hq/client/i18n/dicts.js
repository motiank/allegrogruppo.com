// Joya Headquarter dictionaries, used by the provider in ./index.js.
// One pair of files per page group so pages can be added without touching each other.
import commonHe from './common.he.js';
import commonEn from './common.en.js';
import ordersHe from './orders.he.js';
import ordersEn from './orders.en.js';
import staffingHe from './staffing.he.js';
import staffingEn from './staffing.en.js';
import mgmtHe from './mgmt.he.js';
import mgmtEn from './mgmt.en.js';
import dataHe from './data.he.js';
import dataEn from './data.en.js';
import paymentsHe from './payments.he.js';
import paymentsEn from './payments.en.js';
import legalHe from './legal.he.js';
import legalEn from './legal.en.js';
import bankSyncHe from './banksync.he.js';
import bankSyncEn from './banksync.en.js';
import beecommSyncHe from './beecommsync.he.js';
import beecommSyncEn from './beecommsync.en.js';
import chequesHe from './cheques.he.js';
import chequesEn from './cheques.en.js';
import bankLinesHe from './banklines.he.js';
import bankLinesEn from './banklines.en.js';
import statementReconHe from './statementrecon.he.js';
import statementReconEn from './statementrecon.en.js';
import invoicesHe from './invoices.he.js';
import invoicesEn from './invoices.en.js';
import teamHe from './team.he.js';
import teamEn from './team.en.js';
import bankMissingHe from './bankmissing.he.js';
import bankMissingEn from './bankmissing.en.js';

export const joyaHe = { ...commonHe, ...ordersHe, ...staffingHe, ...mgmtHe, ...dataHe, ...paymentsHe, ...legalHe, ...bankSyncHe, ...beecommSyncHe, ...chequesHe, ...bankLinesHe, ...statementReconHe, ...invoicesHe, ...teamHe, ...bankMissingHe };
export const joyaEn = { ...commonEn, ...ordersEn, ...staffingEn, ...mgmtEn, ...dataEn, ...paymentsEn, ...legalEn, ...bankSyncEn, ...beecommSyncEn, ...chequesEn, ...bankLinesEn, ...statementReconEn, ...invoicesEn, ...teamEn, ...bankMissingEn };
