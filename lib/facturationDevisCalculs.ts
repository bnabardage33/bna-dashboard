import {
  arrondirCentimes,
  calculerRetenueFacture,
  type LigneFacturation,
} from "@/lib/retenueCalculs";
import {
  construireLignesDeductionFacturesAnterieures,
  type FactureAnterieurePourSolde,
  type LigneDevis,
} from "@/lib/devisCalcul";
import { fmtEuro } from "@/lib/financeCalculs";

export interface FactureExistanteCapacite {
  id: string;
  numero?: string | null;
  type_facture: string | null;
  statut: string | null;
  total_ht?: number | null;
  tva_pct?: number | null;
  autoliquidation_tva?: boolean | null;
  facture_origine_id?: string | null;
  lignes: unknown;
}

export interface CapaciteFacturationDevis {
  autorise: boolean;
  raisonRefus?: string;
  totalDevisHt: number;
  totalFactureHt: number;
  resteFacturableHt: number;
  resteFacturablePct: number;
  pctDejaFacture: number;
  tranchesRestantesHt: Record<number, number>;
}

/**
 * Calcule la capacité de facturation restante sur un devis en tenant compte
 * des factures émises/brouillon (acompte, situation, solde, totale) et en
 * réintégrant les avoirs comptables non annulés.
 * Empêche toute sur-facturation au-delà de 100 % du devis.
 */
export function calculerCapaciteFacturationDevis(params: {
  devisStatut: string;
  lignesDevis: ReadonlyArray<LigneDevis | LigneFacturation>;
  tvaDefautDevis?: number | null;
  autoliquidationTva?: boolean | null;
  facturesLiees: ReadonlyArray<FactureExistanteCapacite>;
}): CapaciteFacturationDevis {
  const {
    devisStatut,
    lignesDevis,
    tvaDefautDevis = 10,
    autoliquidationTva = false,
    facturesLiees,
  } = params;

  const calculDevis = calculerRetenueFacture({
    lignes: lignesDevis as LigneFacturation[],
    retenue_garantie_pct: 0,
    tva_defaut_pct: tvaDefautDevis ?? 10,
    autoliquidation_tva: Boolean(autoliquidationTva),
  });

  const totalDevisHt = calculDevis.total_ht;
  const tranchesRestantesHt: Record<number, number> = {};
  for (const t of calculDevis.tranches) {
    tranchesRestantesHt[t.taux_tva] = t.base_ht;
  }

  if (devisStatut === "refuse" || devisStatut === "annule") {
    return {
      autorise: false,
      raisonRefus: `Le devis est au statut « ${devisStatut} » et ne peut plus être facturé.`,
      totalDevisHt,
      totalFactureHt: 0,
      resteFacturableHt: 0,
      resteFacturablePct: 0,
      pctDejaFacture: 0,
      tranchesRestantesHt: {},
    };
  }

  let totalFactureHt = 0;

  for (const f of facturesLiees) {
    if (f.statut === "annulee") continue;

    const lignesF = Array.isArray(f.lignes) ? (f.lignes as LigneFacturation[]) : [];
    const estAvoir = f.type_facture === "avoir";
    const calcF = calculerRetenueFacture({
      lignes: lignesF,
      retenue_garantie_pct: 0,
      tva_defaut_pct: f.tva_pct ?? tvaDefautDevis ?? 10,
      autoliquidation_tva: Boolean(f.autoliquidation_tva ?? autoliquidationTva),
      autoriser_negatif: estAvoir,
    });

    const htFacture =
      typeof f.total_ht === "number" && Number.isFinite(f.total_ht)
        ? f.total_ht
        : calcF.total_ht;

    totalFactureHt = arrondirCentimes(totalFactureHt + htFacture);

    for (const tr of calcF.tranches) {
      tranchesRestantesHt[tr.taux_tva] = arrondirCentimes(
        (tranchesRestantesHt[tr.taux_tva] ?? 0) - tr.base_ht
      );
    }
  }

  const totalFactureSecurise = Math.max(0, arrondirCentimes(totalFactureHt));
  const resteFacturableHt = Math.max(0, arrondirCentimes(totalDevisHt - totalFactureSecurise));
  const pctDejaFacture =
    totalDevisHt > 0
      ? Math.min(100, arrondirCentimes((totalFactureSecurise / totalDevisHt) * 100))
      : 0;
  const resteFacturablePct =
    totalDevisHt > 0
      ? Math.max(0, arrondirCentimes((resteFacturableHt / totalDevisHt) * 100))
      : 0;

  for (const k of Object.keys(tranchesRestantesHt)) {
    const taux = Number(k);
    tranchesRestantesHt[taux] = Math.max(0, tranchesRestantesHt[taux]);
  }

  if (resteFacturableHt <= 0.01) {
    return {
      autorise: false,
      raisonRefus: "Ce devis est déjà intégralement facturé (reste facturable : 0,00 €).",
      totalDevisHt,
      totalFactureHt: totalFactureSecurise,
      resteFacturableHt: 0,
      resteFacturablePct: 0,
      pctDejaFacture: 100,
      tranchesRestantesHt,
    };
  }

  return {
    autorise: true,
    totalDevisHt,
    totalFactureHt: totalFactureSecurise,
    resteFacturableHt,
    resteFacturablePct,
    pctDejaFacture,
    tranchesRestantesHt,
  };
}

export type ResultatSituationDifferentielle =
  | {
      ok: true;
      lignes: LigneDevis[];
      montantNetHt: number;
    }
  | {
      ok: false;
      erreur: string;
    };

/**
 * Construit les lignes d'une facture de situation différentielle (N vs N-1) :
 * - Chiffre chaque ligne du devis à l'avancement cumulé demandé (`pctCumule` %)
 * - Déduit automatiquement les factures d'acompte et situations antérieures
 *   par tranche de TVA via `construireLignesDeductionFacturesAnterieures`.
 */
export function construireLignesSituationDifferentielle(params: {
  pctCumule: number;
  pctDejaFacture: number;
  lignesDevis: ReadonlyArray<LigneDevis>;
  facturesAnterieures: FactureAnterieurePourSolde[];
  tvaDefautDevis: number;
  autoliquidationTva?: boolean;
}): ResultatSituationDifferentielle {
  const {
    pctCumule,
    pctDejaFacture,
    lignesDevis,
    facturesAnterieures,
    tvaDefautDevis,
    autoliquidationTva = false,
  } = params;

  if (!Number.isFinite(pctCumule) || pctCumule <= 0 || pctCumule > 100) {
    return {
      ok: false,
      erreur: "L'avancement cumulé doit être compris entre 0,1 % et 100 %.",
    };
  }

  if (pctCumule <= pctDejaFacture + 0.01) {
    return {
      ok: false,
      erreur: `L'avancement cumulé (${pctCumule} %) doit être supérieur au cumul déjà facturé (${pctDejaFacture} %).`,
    };
  }

  const ratio = pctCumule / 100;
  const lignesCumulees: LigneDevis[] = (lignesDevis || [])
    .filter((l) => !l.a_chiffrer)
    .map((l) => ({
      ...l,
      designation: `[Avancement cumulé ${pctCumule}%] ${l.designation}`,
      pu_ht:
        typeof l.pu_ht === "number"
          ? arrondirCentimes(l.pu_ht * ratio)
          : null,
    }));

  const deductions = construireLignesDeductionFacturesAnterieures(
    facturesAnterieures,
    autoliquidationTva ? 0 : tvaDefautDevis
  );

  const toutes = [...lignesCumulees, ...deductions];
  const calcNet = calculerRetenueFacture({
    lignes: toutes as LigneFacturation[],
    retenue_garantie_pct: 0,
    tva_defaut_pct: tvaDefautDevis,
    autoliquidation_tva: autoliquidationTva,
  });

  if (calcNet.total_ht <= 0) {
    return {
      ok: false,
      erreur: `Le montant net HT de la situation (${fmtEuro(calcNet.total_ht)}) doit être positif après déduction des situations antérieures.`,
    };
  }

  return {
    ok: true,
    lignes: toutes,
    montantNetHt: calcNet.total_ht,
  };
}
