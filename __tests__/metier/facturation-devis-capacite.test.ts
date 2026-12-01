import { describe, it, expect } from "vitest";
import {
  calculerCapaciteFacturationDevis,
  construireLignesSituationDifferentielle,
} from "@/lib/facturationDevisCalculs";
import type { LigneDevis } from "@/lib/devisCalcul";

const lignesDevisMultiTva: LigneDevis[] = [
  {
    catalogue_id: null,
    designation: "Pose terrasse",
    qte: 1,
    unite: "forfait",
    pu_ht: 600,
    tva_pct: 10,
    a_chiffrer: false,
  },
  {
    catalogue_id: null,
    designation: "Pergola alu",
    qte: 1,
    unite: "forfait",
    pu_ht: 400,
    tva_pct: 20,
    a_chiffrer: false,
  },
];

describe("calculerCapaciteFacturationDevis", () => {
  it("calcule 100 % de capacité disponible sans facture préalable", () => {
    const cap = calculerCapaciteFacturationDevis({
      devisStatut: "accepte",
      lignesDevis: lignesDevisMultiTva,
      tvaDefautDevis: 10,
      facturesLiees: [],
    });

    expect(cap.autorise).toBe(true);
    expect(cap.totalDevisHt).toBe(1000);
    expect(cap.totalFactureHt).toBe(0);
    expect(cap.resteFacturableHt).toBe(1000);
    expect(cap.resteFacturablePct).toBe(100);
    expect(cap.tranchesRestantesHt[10]).toBe(600);
    expect(cap.tranchesRestantesHt[20]).toBe(400);
  });

  it("déduit les acomptes/situations et réintègre les avoirs", () => {
    const cap = calculerCapaciteFacturationDevis({
      devisStatut: "accepte",
      lignesDevis: lignesDevisMultiTva,
      tvaDefautDevis: 10,
      facturesLiees: [
        {
          id: "fac-1",
          type_facture: "acompte",
          statut: "emise",
          total_ht: 300,
          tva_pct: 10,
          lignes: [{ qte: 1, pu_ht: 300, tva_pct: 10 }],
        },
        {
          id: "sit-1",
          type_facture: "situation",
          statut: "payee",
          total_ht: 400,
          tva_pct: 20,
          lignes: [{ qte: 1, pu_ht: 400, tva_pct: 20 }],
        },
        {
          id: "avo-1",
          type_facture: "avoir",
          statut: "emise",
          total_ht: -100,
          tva_pct: 20,
          lignes: [{ qte: 1, pu_ht: -100, tva_pct: 20 }],
        },
      ],
    });

    expect(cap.autorise).toBe(true);
    expect(cap.totalFactureHt).toBe(600);
    expect(cap.resteFacturableHt).toBe(400);
    expect(cap.pctDejaFacture).toBe(60);
    expect(cap.resteFacturablePct).toBe(40);
  });

  it("bloque la facturation quand 100 % du devis est déjà facturé", () => {
    const cap = calculerCapaciteFacturationDevis({
      devisStatut: "signe",
      lignesDevis: lignesDevisMultiTva,
      facturesLiees: [
        {
          id: "fac-totale",
          type_facture: "solde",
          statut: "emise",
          total_ht: 1000,
          lignes: lignesDevisMultiTva,
        },
      ],
    });

    expect(cap.autorise).toBe(false);
    expect(cap.resteFacturableHt).toBe(0);
    expect(cap.raisonRefus).toContain("intégralement facturé");
  });

  it("refuse la facturation sur un devis refusé ou annulé", () => {
    const cap = calculerCapaciteFacturationDevis({
      devisStatut: "refuse",
      lignesDevis: lignesDevisMultiTva,
      facturesLiees: [],
    });
    expect(cap.autorise).toBe(false);
  });
});

describe("construireLignesSituationDifferentielle", () => {
  it("refuse un avancement cumulé inférieur ou égal au déjà facturé", () => {
    const res = construireLignesSituationDifferentielle({
      pctCumule: 30,
      pctDejaFacture: 30,
      lignesDevis: lignesDevisMultiTva,
      facturesAnterieures: [],
      tvaDefautDevis: 10,
    });
    expect(res.ok).toBe(false);
  });

  it("déduit les situations/acomptes antérieurs pour produire le net différentiel N vs N-1", () => {
    const res = construireLignesSituationDifferentielle({
      pctCumule: 70,
      pctDejaFacture: 30,
      lignesDevis: lignesDevisMultiTva,
      facturesAnterieures: [
        {
          numero: "FAC-2026-0001",
          type_facture: "acompte",
          statut: "emise",
          tva_pct: 10,
          lignes: [{ qte: 1, pu_ht: 300, tva_pct: 10 }],
        },
      ],
      tvaDefautDevis: 10,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // 70% de 1000 = 700, moins 300 déjà facturés = 400 net HT
    expect(res.montantNetHt).toBe(400);
    expect(res.lignes.some((l) => l.designation.includes("Avancement cumulé 70%"))).toBe(true);
    expect(res.lignes.some((l) => l.designation.includes("FAC-2026-0001"))).toBe(true);
  });
});
