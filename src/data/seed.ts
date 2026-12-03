import { INITIAL_KPI_DEFINITIONS, INITIAL_SETTINGS } from '../constants/defaultSettings.ts';
import type { Driver, Factory, GoalConfig, Trip, Vehicle } from '../types.ts';

export { INITIAL_KPI_DEFINITIONS, INITIAL_SETTINGS };

export const INITIAL_FACTORIES: Factory[] = [
  {
    id: '950',
    code: '950',
    name: 'ITAPISSUMA',
    uf: 'PE',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: '426',
    code: '426',
    name: 'FONTE DA MATA',
    uf: 'PB',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: '3006',
    code: '3006',
    name: 'ÁGUAS CLARAS',
    uf: 'SE',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: '436',
    code: '436',
    name: 'AQUIRAZ',
    uf: 'CE',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: '421',
    code: '421',
    name: 'CAMAÇARI',
    uf: 'BA',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

export const INITIAL_DRIVERS: Driver[] = [
  {
    id: 'drv-9013',
    code: '9013',
    name: 'ALUISIO ALVES DE ALMEIDA JUNIOR',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'drv-G1060',
    code: 'G1060',
    name: 'HILDO STEFANI AQUINO MELO',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'drv-G1021',
    code: 'G1021',
    name: 'JOSE EDUARDO DA SILVA CAVALCANTI',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'drv-G1110',
    code: 'G1110',
    name: 'LUCAS GOMES TORQUATO',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'drv-G1044',
    code: 'G1044',
    name: 'MANOEL MESSIAS VITORINO DA SILVA',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'drv-G1053',
    code: 'G1053',
    name: 'ADELSON SANTOS DE ARAUJO',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

export const INITIAL_VEHICLES: Vehicle[] = [
  {
    id: 'veh-RLT5J54',
    plate: 'RLT5J54',
    model: 'Carreta Rodoviária',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'veh-RLT5J44',
    plate: 'RLT5J44',
    model: 'Carreta Rodoviária',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'veh-RLU3F59',
    plate: 'RLU3F59',
    model: 'Carreta Rodoviária',
    status: 'ATIVO',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

export const INITIAL_TRIPS: Trip[] = [];
export const INITIAL_GOALS: GoalConfig[] = [];
export const INITIAL_OCCURRENCES = [];
export const INITIAL_USERS = [
  {
    id: 'usr-admin-1',
    matricula: 'G1073',
    name: 'KATHYEL',
    role: 'ADMINISTRADOR' as const,
    active: true,
    createdAt: new Date().toISOString(),
  },
];
