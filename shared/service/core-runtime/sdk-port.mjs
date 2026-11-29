// Runtime values used by the unchanged LifeOps core. No UI or network shim.
import {parse, stringify} from 'yaml';
export class TFile {}
export class TFolder {}
export const normalizePath = value => String(value).replace(/\\/gu, '/').replace(/\/{2,}/gu, '/').replace(/^\.\//u, '').replace(/\/$/u, '');
export const parseYaml = value => parse(value, {maxAliasCount: 100, uniqueKeys: true, logLevel: 'silent'});
export const stringifyYaml = value => stringify(value);
