import { calculerRetenueFacture, type LigneFacturation } from "@/lib/retenueCalculs";
import { fmtEuro } from "@/lib/financeCalculs";

export type ModeAvoir = "total" | "partiel_montant" | "partiel_pourcentage";

export type FactureOrigineSource = {
  id: string;
  numero: string;
  date_emission: string;
  objet: string | null;
  tva_pct: number;
  autoliquidation_tva?: boolean;
  retenue_garantie_pct?: number | null;
  net_a_payer_ttc?: number | null;
  lignes: LigneFacturation[];
};

function arrondir2(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Calcule le reste à devoir (plafond d'un avoir) sur une facture d'origine,
 * en déduisant les règlements encaissés et les avoirs déjà émis.
 */
export function calculerResteADevoirFacture(
  netAPayerOrigineTtc: number,
  reglements: ReadonlyArray<{ montant_ttc: number }>,
  avoirsExistants: ReadonlyArray<{ net_a_payer_ttc?: number | null; statut?: string }>
): number {
  const totalRegle = reglements.reduce((s, r) => s + Math.max(0, Number(r.montant_ttc) || 0), 0);
  const totalAvoirs = avoirsExistants
    .filter((a) => a.statut !== "annulee")
    .reduce((s, a) => s + Math.abs(Number(a.net_a_payer_ttc) || 0), 0);

  return Math.max(0, arrondir2(netAPayerOrigineTtc - totalRegle - totalAvoirs));
}

export type ResultatConstructionAvoir =
  | {
      ok: true;
      lignes: LigneFacturation[];
      montantTtcEstime: number;
      objetFormate: string;
    }
  | {
      ok: false;
      erreur: string;
    };

/**
 * Construit les lignes négatives d'un avoir (total ou partiel) en préservant
 * la répartition multi-TVA de la facture d'origine et en plafonnant au reste à devoir.
 */
export function construireLignesAvoir(params: {
  factureOrigine: FactureOrigineSource;
  mode: ModeAvoir;
  montantTtc?: number;
  pourcentage?: number;
  motif: string;
  resteADevoirTtc: number;
}): ResultatConstructionAvoir {
  const { factureOrigine, mode, motif, resteADevoirTtc } = params;
  const motifPropre = motif.trim();
  if (!motifPropre) {
    return { ok: false, erreur: "Le motif de l'avoir est obligatoire." };
  }

  const dateFr = factureOrigine.date_emission
    ? new Date(factureOrigine.date_emission).toLocaleDateString("fr-FR")
    : "";
  const refDate = dateFr ? ` (du ${dateFr})` : "";
  const objetFormate = `Avoir sur facture ${factureOrigine.numero}${refDate} — Motif : ${motifPropre}`;

  const calculOrigine = calculerRetenueFacture({
    lignes: factureOrigine.lignes,
    retenue_garantie_pct: factureOrigine.retenue_garantie_pct ?? 0,
    tva_defaut_pct: factureOrigine.tva_pct,
    autoliquidation_tva: Boolean(factureOrigine.autoliquidation_tva),
  });
  const totalOrigineTtc =
    factureOrigine.net_a_payer_ttc !== undefined && factureOrigine.net_a_payer_ttc !== null
      ? factureOrigine.net_a_payer_ttc
      : calculOrigine.net_a_payer_ttc;

  if (mode === "total") {
    const lignes = factureOrigine.lignes.map((l) => ({
      ...l,
      pu_ht: -Math.abs(Number(l.pu_ht ?? 0)),
    }));
    return {
      ok: true,
      lignes,
      montantTtcEstime: arrondir2(Math.abs(totalOrigineTtc)),
      objetFormate,
    };
  }

  if (resteADevoirTtc <= 0) {
    return {
      ok: false,
      erreur: "Aucun reste à devoir disponible sur cette facture pour émettre un avoir partiel.",
    };
  }

  let ratio = 0;
  let montantCibleTtc = 0;

  if (mode === "partiel_pourcentage") {
    const pct = Number(params.pourcentage);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return { ok: false, erreur: "Le pourcentage de l'avoir doit être compris entre 0 et 100 %." };
    }
    ratio = pct / 100;
    montantCibleTtc = arrondir2(totalOrigineTtc * ratio);
  } else {
    const m = Number(params.montantTtc);
    if (!Number.isFinite(m) || m <= 0) {
      return { ok: false, erreur: "Le montant de l'avoir doit être supérieur à 0 €." };
    }
    montantCibleTtc = arrondir2(m);
    ratio = totalOrigineTtc > 0 ? montantCibleTtc / totalOrigineTtc : 0;
  }

  if (montantCibleTtc > resteADevoirTtc + 0.01) {
    return {
      ok: false,
      erreur: `Le montant de l'avoir (${fmtEuro(montantCibleTtc)}) dépasse le reste à devoir (${fmtEuro(resteADevoirTtc)}).`,
    };
  }

  // Ventilation proportionnelle par tranche de TVA de la facture d'origine
  const tranches = calculOrigine.tranches.filter((t) => t.montant_ttc > 0);
  if (tranches.length > 0 && ratio > 0) {
    const lignes: LigneFacturation[] = tranches.map((tranche) => {
      const partTtc = tranche.montant_ttc * ratio;
      const taux = factureOrigine.autoliquidation_tva ? 0 : tranche.taux_tva;
      const partHt = arrondir2(partTtc / (1 + taux / 100));
      return {
        designation: `Avoir partiel (${motifPropre})${tranches.length > 1 ? ` — TVA ${taux} %` : ""}`,
        description: `Référence facture ${factureOrigine.numero}${refDate}`,
        qte: 1,
        unite: "forfait",
        pu_ht: -Math.abs(partHt),
        tva_pct: taux,
      };
    });

    return {
      ok: true,
      lignes,
      montantTtcEstime: montantCibleTtc,
      objetFormate,
    };
  }

  const tauxDefaut = factureOrigine.autoliquidation_tva ? 0 : factureOrigine.tva_pct;
  const ht = arrondir2(montantCibleTtc / (1 + tauxDefaut / 100));
  return {
    ok: true,
    lignes: [
      {
        designation: `Avoir partiel (${motifPropre})`,
        description: `Référence facture ${factureOrigine.numero}${refDate}`,
        qte: 1,
        unite: "forfait",
        pu_ht: -Math.abs(ht),
        tva_pct: tauxDefaut,
      },
    ],
    montantTtcEstime: montantCibleTtc,
    objetFormate,
  };
}

/**
 * Extrait la référence d'origine et le motif depuis l'objet d'un avoir
 * lorsqu'ils ne sont pas passés séparément.
 */
export function extraireDetailsAvoirDepuisObjet(objet: string | null): {
  reference: string | null;
  motif: string | null;
} {
  if (!objet) return { reference: null, motif: null };
  const refMatch = objet.match(/Avoir sur facture\s+([^\s—]+(?:\s*\(du\s*[^)]+\))?)/i);
  const motifMatch = objet.match(/Motif\s*:\s*(.+)$/i);
  return {
    reference: refMatch ? refMatch[1].trim() : null,
    motif: motifMatch ? motifMatch[1].trim() : null,
  };
}
