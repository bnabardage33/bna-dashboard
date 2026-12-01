import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import DocumentPDF, { type Client, type DocumentData, type Entreprise } from "@/components/DocumentPDF";
import {
  calculerResteADevoirFacture,
  construireLignesAvoir,
  extraireDetailsAvoirDepuisObjet,
  type FactureOrigineSource,
} from "@/lib/avoirCalculs";

const factureOrigineBase: FactureOrigineSource = {
  id: "fac-1",
  numero: "FAC-2026-0042",
  date_emission: "2026-05-10",
  objet: "Rénovation toiture",
  tva_pct: 10,
  autoliquidation_tva: false,
  retenue_garantie_pct: 0,
  net_a_payer_ttc: 1150,
  lignes: [
    {
      designation: "Fourniture tuiles",
      qte: 1,
      unite: "forfait",
      pu_ht: 500,
      tva_pct: 10,
    },
    {
      designation: "Isolation combles",
      qte: 1,
      unite: "forfait",
      pu_ht: 500,
      tva_pct: 20,
    },
  ],
};

describe("calculerResteADevoirFacture", () => {
  it("déduit les règlements et les avoirs non annulés", () => {
    const reste = calculerResteADevoirFacture(
      1150,
      [{ montant_ttc: 300 }, { montant_ttc: 150 }],
      [
        { net_a_payer_ttc: -200, statut: "emise" },
        { net_a_payer_ttc: -999, statut: "annulee" },
      ]
    );
    expect(reste).toBe(500);
  });

  it("ne descend jamais sous zéro", () => {
    const reste = calculerResteADevoirFacture(100, [{ montant_ttc: 150 }], []);
    expect(reste).toBe(0);
  });
});

describe("construireLignesAvoir", () => {
  it("rejette un motif vide", () => {
    const res = construireLignesAvoir({
      factureOrigine: factureOrigineBase,
      mode: "total",
      motif: "   ",
      resteADevoirTtc: 1150,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.erreur).toContain("motif");
    }
  });

  it("génère des lignes négatives pour une annulation totale", () => {
    const res = construireLignesAvoir({
      factureOrigine: factureOrigineBase,
      mode: "total",
      motif: "Annulation complète",
      resteADevoirTtc: 1150,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.lignes).toHaveLength(2);
      expect(res.lignes[0].pu_ht).toBe(-500);
      expect(res.lignes[1].pu_ht).toBe(-500);
      expect(res.montantTtcEstime).toBe(1150);
      expect(res.objetFormate).toContain("FAC-2026-0042");
      expect(res.objetFormate).toContain("Motif : Annulation complète");
    }
  });

  it("répartit un avoir partiel en montant TTC proportionnellement aux tranches de TVA", () => {
    const res = construireLignesAvoir({
      factureOrigine: factureOrigineBase,
      mode: "partiel_montant",
      montantTtc: 575, // exactement 50% de 1150
      motif: "Remise commerciale 50 %",
      resteADevoirTtc: 1150,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.lignes).toHaveLength(2);
      expect(res.lignes[0].tva_pct).toBe(10);
      expect(res.lignes[0].pu_ht).toBe(-250);
      expect(res.lignes[1].tva_pct).toBe(20);
      expect(res.lignes[1].pu_ht).toBe(-250);
      expect(res.montantTtcEstime).toBe(575);
    }
  });

  it("calcule un avoir partiel par pourcentage", () => {
    const res = construireLignesAvoir({
      factureOrigine: factureOrigineBase,
      mode: "partiel_pourcentage",
      pourcentage: 20,
      motif: "Geste commercial",
      resteADevoirTtc: 1150,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.montantTtcEstime).toBe(230);
      expect(res.lignes[0].pu_ht).toBe(-100);
      expect(res.lignes[1].pu_ht).toBe(-100);
    }
  });

  it("refuse un avoir partiel dépassant le reste à devoir", () => {
    const res = construireLignesAvoir({
      factureOrigine: factureOrigineBase,
      mode: "partiel_montant",
      montantTtc: 600,
      motif: "Trop élevé",
      resteADevoirTtc: 400,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.erreur).toContain("dépasse le reste à devoir");
    }
  });
});

describe("extraireDetailsAvoirDepuisObjet", () => {
  it("extrait la référence et le motif depuis l'objet formaté", () => {
    const details = extraireDetailsAvoirDepuisObjet(
      "Avoir sur facture FAC-2026-0042 (du 10/05/2026) — Motif : Erreur de métré"
    );
    expect(details.reference).toBe("FAC-2026-0042 (du 10/05/2026)");
    expect(details.motif).toBe("Erreur de métré");
  });
});

describe("DocumentPDF — Facture d'avoir", () => {
  const entreprise: Entreprise = {
    raison_sociale: "BNA Bâtiment",
    siret: "12345678900012",
    telephone: "0102030405",
    email: "contact@bna.fr",
    adresse: "10 rue des Artisans",
    code_postal: "75001",
    ville: "Paris",
    assurance: "Décennale AXA",
    iban: null,
    bic: null,
    mentions_legales: null,
    logo_url: null,
  };

  const client: Client = {
    nom: "Jean Dupont",
    societe: null,
    adresse_facturation: "5 avenue Victor Hugo",
    code_postal: "69002",
    ville: "Lyon",
    tel: null,
    email: null,
  };

  it("affiche FACTURE D'AVOIR, la référence d'origine, le motif et NET À DÉDUIRE TTC", () => {
    const doc: DocumentData = {
      kind: "facture",
      numero: "AVO-2026-0001",
      statut: "emise",
      date_emission: "2026-05-20",
      objet: "Avoir sur facture FAC-2026-0042 (du 10/05/2026) — Motif : Remise commerciale",
      adresse_chantier: "5 avenue Victor Hugo, Lyon",
      type_travaux: "Couverture",
      type_facture: "avoir",
      facture_origine_numero: "FAC-2026-0042",
      facture_origine_date: "2026-05-10",
      motif_avoir: "Remise commerciale",
      tva_pct: 10,
      lignes: [
        {
          designation: "Avoir partiel (Remise commerciale)",
          qte: 1,
          unite: "forfait",
          pu_ht: -200,
          tva_pct: 10,
        },
      ],
    };

    const html = renderToStaticMarkup(
      <DocumentPDF doc={doc} entreprise={entreprise} client={client} />
    );

    expect(html).toContain("FACTURE D&#x27;AVOIR");
    expect(html).toContain("FAC-2026-0042");
    expect(html).toContain("10/05/2026");
    expect(html).toContain("Remise commerciale");
    expect(html).toContain("NET À DÉDUIRE TTC");
  });
});
