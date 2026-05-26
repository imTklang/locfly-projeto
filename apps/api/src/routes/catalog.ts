import { Router, type Request, type Response } from 'express';
import { prisma } from '../db';
import { logger } from '../logger';
import { redisConnection } from '../queue/connection';
import { scrapeMovida } from '../../../../packages/scrapers/src/scrapers/movida';
import { scrapeUnidas } from '../../../../packages/scrapers/src/scrapers/unidas';
import { scrapeFoco } from '../../../../packages/scrapers/src/scrapers/foco';
import { fetchLocalizaGrupos } from '../../../../packages/scrapers/src/crawlers/localiza-api';
import type { ScrapedOffer } from '../../../../packages/scrapers/src/types';

const router = Router();
const CACHE_KEY = 'catalog:featured';
const CACHE_TTL = 30 * 60; // 30 min

const LOCALIZA_DEEP_LINK = 'https://www.localiza.com/brasil/pt-br/grupos-de-carros';

// FOCO: todos os 22 códigos únicos de loja disponíveis no Brasil (confirmado via /api/depots)
const FOCO_CITIES = [
  // Sudeste
  'São Paulo', 'Congonhas', 'Campinas', 'Ribeirão Preto', 'Navegantes',
  'Rio de Janeiro', 'Santos Dumont', 'Belo Horizonte', 'Vitória',
  // Sul
  'Curitiba', 'Porto Alegre', 'Florianópolis',
  // Centro-Oeste
  'Goiânia', 'Campo Grande',
  // Nordeste
  'Natal', 'Salvador', 'Fortaleza', 'Recife', 'Maceió', 'João Pessoa', 'Aracaju', 'Porto Seguro',
];

// Movida: 15 cidades — preços variam por praça, cada cidade nova gera ~12 entradas únicas
const MOVIDA_CITIES = [
  // Sudeste
  'São Paulo', 'Rio de Janeiro', 'Campinas', 'Belo Horizonte',
  // Sul
  'Curitiba', 'Porto Alegre', 'Florianópolis',
  // Centro-Oeste
  'Brasília', 'Goiânia', 'Cuiabá',
  // Norte
  'Manaus',
  // Nordeste
  'Fortaleza', 'Recife', 'Salvador', 'Natal',
];

// Unidas: 28 cidades — cobre 28 lojas únicas dos 107 stores disponíveis no Brasil
const UNIDAS_CITIES = [
  // Sudeste — aeroporto vs cidade captura tier pricing diferente
  'São Paulo', 'Guarulhos', 'Campinas', 'Ribeirão Preto',
  'Rio de Janeiro', 'Galeão', 'Belo Horizonte', 'Confins',
  // Sul
  'Curitiba', 'Porto Alegre', 'Florianópolis', 'Caxias do Sul', 'Londrina', 'Maringá',
  // Centro-Oeste
  'Brasília', 'Goiânia', 'Campo Grande', 'Cuiabá',
  // Norte
  'Manaus', 'Belém', 'Porto Velho',
  // Nordeste
  'Fortaleza', 'Recife', 'Salvador', 'Natal', 'Maceió', 'João Pessoa', 'Aracaju',
];

function addDays(d: Date, n: number): string {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r.toISOString().split('T')[0];
}

function toDbRow(o: ScrapedOffer) {
  return {
    provider: o.provider as never,
    model: o.model,
    category: o.category as never,
    price: o.price,
    transmission: o.transmission,
    hasAC: o.hasAC,
    seats: o.seats,
    deepLink: o.deepLink,
    imageUrl: o.imageUrl ?? null,
  };
}

router.get('/', async (_req: Request, res: Response) => {
  try {
    // 1. Redis cache
    try {
      const hit = await redisConnection.get(CACHE_KEY);
      if (hit) {
        logger.info('catalog: Redis hit');
        return res.json(JSON.parse(hit));
      }
    } catch { /* Redis indisponível */ }

    // 2. DB existente
    const existing = await prisma.carOffer.findMany({ orderBy: [{ provider: 'asc' }, { price: 'asc' }] });
    if (existing.length > 0) {
      logger.info(`catalog: DB hit (${existing.length} carros)`);
      try { await redisConnection.set(CACHE_KEY, JSON.stringify(existing), 'EX', CACHE_TTL); } catch {}
      return res.json(existing);
    }

    // 3. Coleta máxima: múltiplas fontes e cidades em paralelo
    logger.info('catalog: iniciando coleta máxima...');
    const today = new Date();
    const startDate = addDays(today, 7);
    const endDate = addDays(today, 14);

    const jobs = [
      // Localiza: API pública nacional (~45 grupos com preços estimados)
      fetchLocalizaGrupos()
        .then(grupos => grupos.map(o => ({ ...o, deepLink: LOCALIZA_DEEP_LINK }))),

      // FOCO: 22 lojas únicas em paralelo (~10-20 carros/loja)
      ...FOCO_CITIES.map(city =>
        scrapeFoco({ location: city, startDate, endDate })
          .catch(() => [] as ScrapedOffer[])
      ),

      // Movida: 15 cidades (DOM scraping real)
      ...MOVIDA_CITIES.map(city =>
        scrapeMovida({ location: city, startDate, endDate })
          .catch(() => [] as ScrapedOffer[])
      ),

      // Unidas: 28 cidades (API intercept real)
      ...UNIDAS_CITIES.map(city =>
        scrapeUnidas({ location: city, startDate, endDate })
          .catch(() => [] as ScrapedOffer[])
      ),
    ];

    const settled = await Promise.allSettled(jobs);

    const all: ScrapedOffer[] = [];
    for (const r of settled) {
      if (r.status === 'fulfilled') all.push(...r.value);
    }

    logger.info(`catalog: ${all.length} ofertas brutas coletadas de ${settled.length} fontes`);

    // 4. Dedup leve: remove entradas com provider+model+price exatamente iguais
    const seen = new Set<string>();
    const deduped = all.filter(o => {
      const key = `${o.provider}|${o.model}|${o.price}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    logger.info(`catalog: ${deduped.length} após deduplicação`);

    if (deduped.length > 0) {
      await prisma.carOffer.deleteMany({});
      await prisma.carOffer.createMany({
        data: deduped.map(toDbRow),
        skipDuplicates: true,
      });
    }

    const saved = await prisma.carOffer.findMany({ orderBy: [{ provider: 'asc' }, { price: 'asc' }] });
    try { await redisConnection.set(CACHE_KEY, JSON.stringify(saved), 'EX', CACHE_TTL); } catch {}

    logger.info(`catalog: ${saved.length} carros salvos`);
    return res.json(saved);
  } catch (err) {
    logger.error({ err }, 'catalog: erro');
    return res.status(500).json({ error: 'Falha ao carregar catálogo' });
  }
});

export default router;
