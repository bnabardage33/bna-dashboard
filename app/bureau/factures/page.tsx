"use client";

import { useEffect, useState, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { resoudreContexteEntreprise } from "@/lib/contexteEntreprise";
import type { TablesInsert } from "@/types/supabase";
import type { FactureFinance } from "@/types/finance";
import DocumentPDF from "@/components/DocumentPDF";
import SignaturePad from "@/components/SignaturePad";
import LettreRelancePDF, { RelanceData } from "@/components/LettreRelancePDF";
import { AlertCircle, PenTool } from "lucide-react";
import {
  prochainNumeroFacture,
  prochainNumeroAvoir,
} from "@/lib/numerotationDocuments";
import { fmtEuro } from "@/lib/financeCalculs";
import { Surface } from '@/components/ui/Surface';
import { FloatingActionButton } from '@/components/ui/FloatingActionButton';
import {
  calculerRetenueFacture,
  calculerSoldeRestantDu,
} from "@/lib/retenueCalculs";
import {
  type ModeAvoir,
  calculerResteADevoirFacture,
  construireLignesAvoir,
  extraireDetailsAvoirDepuisObjet,
} from "@/lib/avoirCalculs";
import {
  METIER_BADGE_CONFIG,
  normaliserMetierCode,
  type MetierCode,
  type MetierFiltre,
} from "@/lib/metierBadge";

type CatalogueOuvrage = {
  id: string;
  famille_label: string;
  designation: string;
  description: string;
  unite: string;
  pu_ht: number;
};

type Client = {
  id: string;
  nom: string;
  societe: string | null;
  adresse_facturation: string | null;
  code_postal: string | null;
  ville: string | null;
  tel: string | null;
  email: string | null;
  siren_client?: string | null;
};

type Ligne = { designation: string; description?: string; qte: number; unite: string; pu_ht: number };

type Devis = {
  id: string;
  numero: string;
  client_id: string;
  chantier_id?: string | null;
  objet: string | null;
  adresse_chantier: string | null;
  type_travaux: string | null;
  lignes: Ligne[];
  tva_pct: number;
  autoliquidation_tva?: boolean;
  siren_client?: string | null;
  statut: string;
  devis_parent_id?: string | null;
  is_avenant?: boolean;
};

type ReglementFacture = {
  id: string;
  facture_id: string;
  montant_ttc: number;
  date_reglement: string;
  mode_paiement: string;
  reference: string | null;
};

type Facture = {
  id: string;
  numero: string;
  client_id: string;
  chantier_id?: string | null;
  devis_id: string | null;
  facture_origine_id?: string | null;
  objet: string | null;
  adresse_chantier: string | null;
  type_travaux: string | null;
  date_emission: string;
  echeance: string | null;
  statut: string;
  type_facture: "acompte" | "situation" | "solde" | "totale" | "avoir";
  lignes: Ligne[];
  tva_pct: number;
  autoliquidation_tva?: boolean;
  siren_client?: string | null;
  retenue_garantie_pct?: number | null;
  montant_retenue_ht?: number | null;
  montant_retenue_ttc?: number | null;
  net_a_payer_ttc?: number | null;
  clients: Client | null;
};

type Entreprise = {
  raison_sociale: string;
  siret: string | null;
  telephone: string | null;
  email: string | null;
  adresse: string | null;
  code_postal: string | null;
  ville: string | null;
  assurance: string | null;
  iban: string | null;
  bic: string | null;
  mentions_legales: string | null;
  logo_url: string | null;
};

const LIGNE_VIDE: Ligne = { designation: "", description: "", qte: 1, unite: "forfait", pu_ht: 0 };

export default function FacturesPage() {
  const [metierFilter, setMetierFilter] = useState<MetierFiltre>("tous");
  const [chantierMetierMap, setChantierMetierMap] = useState<Record<string, MetierCode>>({});
  const [factures, setFactures] = useState<Facture[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueOuvrage[]>([]);
  const [devisAcceptes, setDevisAcceptes] = useState<Devis[]>([]);
  const [entreprise, setEntreprise] = useState<Entreprise | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOuvert, setModalOuvert] = useState(false);
  const [apercu, setApercu] = useState<Facture | null>(null);
  const [modeSignature, setModeSignature] = useState(false);
  const [signatureData, setSignatureData] = useState<{ image: string; nom: string } | null>(null);
  const [apercuRelance, setApercuRelance] = useState<{ facture: Facture, penalites: boolean } | null>(null);

  const [depuisDevis, setDepuisDevis] = useState("");
  const [clientId, setClientId] = useState("");
  const [objet, setObjet] = useState("");
  const [adresseChantier, setAdresseChantier] = useState("");
  const [typeTravaux, setTypeTravaux] = useState("");
  const [echeance, setEcheance] = useState("");
  const [typeFacture, setTypeFacture] = useState<"acompte" | "situation" | "solde" | "totale">("totale");
  const [tva, setTva] = useState(10);
  const [lignes, setLignes] = useState<Ligne[]>([{ ...LIGNE_VIDE }]);
  const [totalDevisHT, setTotalDevisHT] = useState<number | null>(null);
  const [dejaFactureHT, setDejaFactureHT] = useState<number | null>(null);
  const [appliquerRetenue, setAppliquerRetenue] = useState(false);
  const [tauxRetenue, setTauxRetenue] = useState(5.0);
  const [chantierIdManuel, setChantierIdManuel] = useState<string | null>(null);
  const [autoliquidationTva, setAutoliquidationTva] = useState(false);
  const [sirenClient, setSirenClient] = useState("");
  const [reglementsParFacture, setReglementsParFacture] = useState<Record<string, ReglementFacture[]>>({});
  const [factureReglement, setFactureReglement] = useState<Facture | null>(null);
  const [montantReglement, setMontantReglement] = useState("");
  const [dateReglement, setDateReglement] = useState(() => new Date().toISOString().split("T")[0]);
  const [modePaiement, setModePaiement] = useState("virement");
  const [referenceReglement, setReferenceReglement] = useState("");
  const [enregistrementEnCours, setEnregistrementEnCours] = useState(false);

  const [avoirCible, setAvoirCible] = useState<Facture | null>(null);
  const [avoirMode, setAvoirMode] = useState<ModeAvoir>("total");
  const [avoirMontantTtc, setAvoirMontantTtc] = useState("");
  const [avoirPourcentage, setAvoirPourcentage] = useState("50");
  const [avoirMotif, setAvoirMotif] = useState("");
  const [avoirErreur, setAvoirErreur] = useState<string | null>(null);
  const [avoirEnCours, setAvoirEnCours] = useState(false);

  const calculFacture = useMemo(() => {
    return calculerRetenueFacture({
      lignes,
      retenue_garantie_pct: appliquerRetenue ? tauxRetenue : 0,
      tva_defaut_pct: tva,
      autoliquidation_tva: autoliquidationTva,
    });
  }, [lignes, appliquerRetenue, tauxRetenue, tva, autoliquidationTva]);

  async function fetchTout() {
    setLoading(true);
    const [facturesRes, clientsRes, devisRes, settingsRes, catRes, reglementsRes, chantiersRes] = await Promise.all([
      supabase
        .from("factures")
        .select("*, clients(*)")
        .order("created_at", { ascending: false }),
      supabase.from("clients").select("*").order("nom"),
      supabase.from("devis").select("*").eq("statut", "accepte"),
      supabase.from("entreprise_settings").select("*").limit(1).maybeSingle(),
      supabase.from("catalogue_ouvrages").select("*").order("designation"),
      supabase
        .from("reglements_factures")
        .select("*")
        .order("date_reglement", { ascending: true }),
      supabase.from("chantiers").select("id, metier"),
    ]);
    if (facturesRes.error) console.error(facturesRes.error);
    else setFactures(facturesRes.data as unknown as Facture[]);
    if (clientsRes.data) setClients(clientsRes.data as Client[]);
    if (catRes && catRes.data) setCatalogue(catRes.data as CatalogueOuvrage[]);
    if (devisRes.data) setDevisAcceptes(devisRes.data as unknown as Devis[]);
    if (settingsRes.data) setEntreprise(settingsRes.data as Entreprise);
    if (chantiersRes?.data) {
      const mMap: Record<string, MetierCode> = {};
      for (const ch of chantiersRes.data as Array<{ id: string; metier?: string | null }>) {
        mMap[ch.id] = normaliserMetierCode(ch.metier);
      }
      setChantierMetierMap(mMap);
    }
    if (reglementsRes && !reglementsRes.error && reglementsRes.data) {
      const grouped: Record<string, ReglementFacture[]> = {};
      for (const r of reglementsRes.data as ReglementFacture[]) {
        if (!grouped[r.facture_id]) grouped[r.facture_id] = [];
        grouped[r.facture_id].push(r);
      }
      setReglementsParFacture(grouped);
    }
    setLoading(false);
  }

  useEffect(() => {
    fetchTout();
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const typeParam = params.get("type");
      const clientParam = params.get("clientId");
      const objetParam = params.get("objet");
      if (typeParam === "solde" || clientParam || objetParam) {
        if (typeParam === "solde") setTypeFacture("solde");
        if (clientParam) setClientId(clientParam);
        if (objetParam) setObjet(objetParam);
        setModalOuvert(true);
      }
    }
  }, []);

  async function chargerDepuisDevis(devisId: string) {
    setDepuisDevis(devisId);
    setTotalDevisHT(null);
    setDejaFactureHT(null);
    if (!devisId) return;
    const d = devisAcceptes.find((x) => x.id === devisId);
    if (!d) return;

    // Récupérer les avenants validés associés à ce devis parent
    const avenants = devisAcceptes.filter((x) => x.devis_parent_id === devisId);
    
    setClientId(d.client_id);
    setObjet(d.objet ?? "");
    setAdresseChantier(d.adresse_chantier ?? "");
    setTypeTravaux(d.type_travaux ?? "");
    setAutoliquidationTva(Boolean(d.autoliquidation_tva));
    setTva(d.autoliquidation_tva ? 0 : d.tva_pct);
    setSirenClient(d.siren_client ?? "");
    
    const lignesCumulees = [...d.lignes, ...avenants.flatMap(a => a.lignes)];
    setLignes(lignesCumulees.length ? lignesCumulees : [{ ...LIGNE_VIDE }]);

    const totalHT = d.lignes.reduce((s, l) => s + l.qte * l.pu_ht, 0);
    const totalAvenantsHT = avenants.reduce((sum, av) => sum + av.lignes.reduce((s, l) => s + l.qte * l.pu_ht, 0), 0);
    
    setTotalDevisHT(totalHT + totalAvenantsHT);

    // Récupérer les factures existantes (sur le devis parent ET les avenants)
    const idsToSearch = [devisId, ...avenants.map(a => a.id)];
    const { data: facturesExistantes } = await supabase
      .from("factures")
      .select("lignes")
      .in("devis_id", idsToSearch);

    const deja = (facturesExistantes ?? []).reduce(
      (s: number, f: { lignes: unknown }) =>
        s + ((f.lignes as { qte: number; pu_ht: number }[]) || []).reduce((t, l) => t + l.qte * l.pu_ht, 0),
      0
    );
    setDejaFactureHT(deja);
  }

  function remplirAcompte(pourcentage = 30) {
    if (totalDevisHT === null || totalDevisHT <= 0) return;
    const montantAcompte = Math.round(totalDevisHT * (pourcentage / 100) * 100) / 100;
    setLignes([
      {
        designation: `Acompte de ${pourcentage}% à la commande`,
        description: objet ? `Acompte de ${pourcentage}% sur : ${objet}` : undefined,
        qte: 1,
        unite: "forfait",
        pu_ht: montantAcompte,
      },
    ]);
    setTypeFacture("acompte");
  }

  function remplirSolde() {
    if (totalDevisHT === null || dejaFactureHT === null) return;
    const reste = Math.max(0, totalDevisHT - dejaFactureHT);
    setLignes([
      {
        designation: "Solde de facturation",
        description: objet || undefined,
        qte: 1,
        unite: "forfait",
        pu_ht: Math.round(reste * 100) / 100,
      },
    ]);
    setTypeFacture("solde");
  }

  function insererDepuisCatalogue(ouvrageId: string) {
    if (!ouvrageId) return;
    const ouv = catalogue.find((o) => o.id === ouvrageId);
    if (!ouv) return;
    setLignes((prev) => {
      const nettes = prev.filter((l) => l.designation.trim() || l.pu_ht > 0);
      return [
        ...nettes,
        {
          designation: ouv.designation,
          description: ouv.description,
          qte: 1,
          unite: ouv.unite,
          pu_ht: ouv.pu_ht,
        },
      ];
    });
  }

  function ajouterLigne() {
    setLignes((l) => [...l, { ...LIGNE_VIDE }]);
  }

  function updateLigne(i: number, patch: Partial<Ligne>) {
    setLignes((l) => l.map((ligne, idx) => (idx === i ? { ...ligne, ...patch } : ligne)));
  }

  function supprimerLigne(i: number) {
    setLignes((l) => l.filter((_, idx) => idx !== i));
  }

  const totalHT = lignes.reduce((s, l) => s + l.qte * l.pu_ht, 0);

  async function creerFacture(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId) return;

    let numero: string;
    try {
      numero = await prochainNumeroFacture();
    } catch (e) {
      // La RPC refuse si le contexte entreprise manque. On remonte ce refus
      // plutôt que de retomber sur un max+1 calculé en JS : sans contrainte
      // UNIQUE sur (entreprise_id, numero), un numéro fabriqué ici produirait
      // un doublon que rien ne signalerait.
      alert("Impossible de numéroter la facture : " + (e as Error).message);
      return;
    }

    const devisChoisi = depuisDevis
      ? devisAcceptes.find((d) => d.id === depuisDevis)
      : null;
    const { chantier_id } = await resoudreContexteEntreprise(
      devisChoisi?.chantier_id || chantierIdManuel
    );

    // Émission sécurisée via l'API Phase 4 POST /api/factures avec calcul serveur
    const res = await fetch("/api/factures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        numero,
        devis_id: depuisDevis || null,
        client_id: clientId,
        chantier_id: chantier_id || null,
        objet: objet || null,
        adresse_chantier: adresseChantier || null,
        type_travaux: typeTravaux || null,
        type_facture: typeFacture,
        statut: "brouillon",
        echeance: echeance || null,
        tva_defaut_pct: autoliquidationTva ? 0 : tva,
        autoliquidation_tva: autoliquidationTva,
        siren_client: sirenClient.trim() || null,
        retenue_garantie_pct: appliquerRetenue ? tauxRetenue : 0,
        lignes,
      }),
    });

    const json = await res.json();
    if (!res.ok || !json.ok) {
      alert("Erreur lors de la création de la facture : " + (json.error || "Erreur serveur"));
      return;
    }

    setModalOuvert(false);
    setDepuisDevis("");
    setClientId("");
    setObjet("");
    setAdresseChantier("");
    setTypeTravaux("");
    setEcheance("");
    setTypeFacture("totale");
    setAppliquerRetenue(false);
    setTauxRetenue(5.0);
    setChantierIdManuel(null);
    setAutoliquidationTva(false);
    setSirenClient("");
    setLignes([{ ...LIGNE_VIDE }]);
    fetchTout();
  }

  async function changerStatut(f: Facture, statut: string) {
    const res = await fetch(`/api/factures/${f.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ statut }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      alert("Erreur lors du changement de statut : " + (json.error || "Erreur serveur"));
      return;
    }
    fetchTout();
  }

  async function supprimerFacture(f: Facture) {
    if (!confirm(`Supprimer la facture ${f.numero} ?`)) return;
    const res = await fetch(`/api/factures/${f.id}`, { method: "DELETE" });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      alert("Erreur lors de la suppression : " + (json.error || "Seule une facture au statut brouillon peut être supprimée"));
      return;
    }
    fetchTout();
  }

  function getResteADevoirPourFacture(f: Facture): number {
    const avoirsLies = factures.filter(
      (x) => x.facture_origine_id === f.id && x.type_facture === "avoir"
    );
    return calculerResteADevoirFacture(
      Number(f.net_a_payer_ttc ?? 0),
      reglementsParFacture[f.id] || [],
      avoirsLies
    );
  }

  function ouvrirModalAvoir(f: Facture) {
    const reste = getResteADevoirPourFacture(f);
    if (reste <= 0) {
      alert(
        `La facture ${f.numero} est déjà soldée ou intégralement couverte par des avoirs.`
      );
      return;
    }
    setAvoirCible(f);
    setAvoirMode("total");
    setAvoirMontantTtc(reste.toFixed(2));
    setAvoirPourcentage("50");
    setAvoirMotif("");
    setAvoirErreur(null);
  }

  async function soumettreAvoir(e: React.FormEvent) {
    e.preventDefault();
    if (!avoirCible) return;
    setAvoirErreur(null);

    const resteADevoir = getResteADevoirPourFacture(avoirCible);
    const montantSaisi = Number(avoirMontantTtc.replace(",", "."));
    const pctSaisi = Number(avoirPourcentage.replace(",", "."));

    const resultatConstruction = construireLignesAvoir({
      factureOrigine: {
        id: avoirCible.id,
        numero: avoirCible.numero,
        date_emission: avoirCible.date_emission,
        objet: avoirCible.objet,
        tva_pct: avoirCible.tva_pct,
        autoliquidation_tva: avoirCible.autoliquidation_tva,
        lignes: avoirCible.lignes,
        net_a_payer_ttc: Number(avoirCible.net_a_payer_ttc ?? 0),
      },
      mode: avoirMode,
      montantTtc: Number.isFinite(montantSaisi) ? montantSaisi : undefined,
      pourcentage: Number.isFinite(pctSaisi) ? pctSaisi : undefined,
      motif: avoirMotif,
      resteADevoirTtc: resteADevoir,
    });

    if (!resultatConstruction.ok) {
      setAvoirErreur(resultatConstruction.erreur);
      return;
    }

    setAvoirEnCours(true);
    try {
      let numeroAvoir: string;
      try {
        numeroAvoir = await prochainNumeroAvoir();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erreur de numérotation AVO";
        setAvoirErreur("Impossible de générer le numéro d'avoir : " + msg);
        return;
      }

      const res = await fetch("/api/factures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          numero: numeroAvoir,
          devis_id: avoirCible.devis_id,
          facture_origine_id: avoirCible.id,
          client_id: avoirCible.client_id,
          chantier_id: avoirCible.chantier_id ?? null,
          objet: resultatConstruction.objetFormate,
          adresse_chantier: avoirCible.adresse_chantier,
          type_travaux: avoirCible.type_travaux,
          type_facture: "avoir",
          statut: "emise",
          annulation_totale: avoirMode === "total",
          tva_defaut_pct: avoirCible.autoliquidation_tva ? 0 : avoirCible.tva_pct,
          autoliquidation_tva: Boolean(avoirCible.autoliquidation_tva),
          siren_client: avoirCible.siren_client || null,
          retenue_garantie_pct: avoirCible.retenue_garantie_pct || 0,
          lignes: resultatConstruction.lignes,
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setAvoirErreur("Erreur lors de l'émission de l'avoir : " + (json?.error || "Erreur serveur"));
        return;
      }

      setAvoirCible(null);
      fetchTout();
    } finally {
      setAvoirEnCours(false);
    }
  }

  function ouvrirModalReglement(f: Facture) {
    const reglements = reglementsParFacture[f.id] || [];
    const ht = f.lignes.reduce((s, l) => s + l.qte * l.pu_ht, 0);
    const ttc = ht * (1 + f.tva_pct / 100);
    const aRetenue = (f.retenue_garantie_pct ?? 0) > 0;
    const netAPayer = f.net_a_payer_ttc ?? (aRetenue ? ttc - (f.montant_retenue_ttc ?? 0) : ttc);
    const solde = calculerSoldeRestantDu(netAPayer, reglements);
    setFactureReglement(f);
    setMontantReglement(solde.reste_a_encaisser_ttc > 0 ? String(solde.reste_a_encaisser_ttc) : "");
    setDateReglement(new Date().toISOString().split("T")[0]);
    setModePaiement("virement");
    setReferenceReglement("");
  }

  async function enregistrerReglement(e: React.FormEvent) {
    e.preventDefault();
    if (!factureReglement) return;
    const montant = parseFloat(montantReglement.replace(",", "."));
    if (!Number.isFinite(montant) || montant <= 0) {
      alert("Veuillez saisir un montant strictement positif.");
      return;
    }
    setEnregistrementEnCours(true);
    try {
      const res = await fetch(`/api/factures/${factureReglement.id}/reglements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          montant_ttc: montant,
          date_reglement: dateReglement,
          mode_paiement: modePaiement,
          reference: referenceReglement.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        alert("Erreur : " + (json?.error || "Impossible d'enregistrer le règlement."));
        return;
      }
      setFactureReglement(null);
      await fetchTout();
    } finally {
      setEnregistrementEnCours(false);
    }
  }

  function imprimer() {
    window.print();
  }

  const caEncaisse = factures
    .filter((f) => f.statut === "payee")
    .reduce((s, f) => s + f.lignes.reduce((t, l) => t + l.qte * l.pu_ht, 0) * (1 + f.tva_pct / 100), 0);
  const enAttente = factures
    .filter((f) => f.statut === "envoyee" || f.statut === "en_attente")
    .reduce((s, f) => s + f.lignes.reduce((t, l) => t + l.qte * l.pu_ht, 0) * (1 + f.tva_pct / 100), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">Factures &amp; Encaissements</h1>
          <p className="text-xs text-gray-400">Émission des factures d&apos;acompte, solde et suivi de la trésorerie</p>
        </div>
        <button
          onClick={() => setModalOuvert(true)}
          className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-red-600/10 transition-all hover:bg-red-700"
        >
          <span>+</span> Nouvelle Facture
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Surface className="p-4 shadow-sm" radius="2xl">
          <p className="text-2xs uppercase font-bold tracking-wider text-gray-400">CA Encaissé (Payé)</p>
          <p className="text-2xl font-black text-white font-mono mt-0.5">{fmtEuro(caEncaisse)}</p>
        </Surface>
        <Surface className="p-4 shadow-sm" radius="2xl">
          <p className="text-2xs uppercase font-bold tracking-wider text-gray-400">En attente de règlement</p>
          <p className="text-2xl font-black text-white font-mono mt-0.5">{fmtEuro(enAttente)}</p>
        </Surface>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[#27272a] bg-[#18181b] p-2.5">
        <span className="text-xs font-semibold text-[#a1a1aa] px-2">Corps d&apos;état :</span>
        {(
          [
            { key: "tous", label: "Tous" },
            { key: "bardage", label: "Bardage" },
            { key: "terrasse", label: "Terrasse" },
            { key: "cloture", label: "Clôture" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => setMetierFilter(opt.key)}
            className={`rounded-xl px-3 py-1 text-xs font-semibold border transition-colors cursor-pointer ${
              metierFilter === opt.key
                ? "border-[#D96B27] bg-[#D96B27] text-white"
                : "border-[#3f3f46] bg-[#27272a] text-[#a1a1aa] hover:text-white"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="rounded-2xl border border-[#27272a] bg-[#18181b]/40 p-12 text-center text-xs text-gray-400">
          Chargement des factures…
        </div>
      ) : factures.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#27272a] bg-[#18181b]/30 p-12 text-center space-y-3">
          <p className="text-sm font-medium text-gray-400">Aucune facture pour l&apos;instant.</p>
          <button
            onClick={() => setModalOuvert(true)}
            className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
          >
            + Créer une première facture
          </button>
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2">
          {factures
            .filter((f) => {
              if (metierFilter === "tous") return true;
              const code =
                (f.chantier_id && chantierMetierMap[f.chantier_id]) ||
                normaliserMetierCode(f.objet);
              return code === metierFilter;
            })
            .map((f) => {
            const ht = f.lignes.reduce((s, l) => s + l.qte * l.pu_ht, 0);
            const ttc = ht * (1 + f.tva_pct / 100);
            const aRetenue = (f.montant_retenue_ttc ?? 0) > 0;
            const netAPayer = f.net_a_payer_ttc ?? (aRetenue ? ttc - (f.montant_retenue_ttc ?? 0) : ttc);
            const nomClient = f.clients?.societe || f.clients?.nom || "Client direct";
            const reglementsFacture = reglementsParFacture[f.id] || [];
            const soldeFacture = calculerSoldeRestantDu(netAPayer, reglementsFacture);
            const metierCode =
              (f.chantier_id && chantierMetierMap[f.chantier_id]) ||
              normaliserMetierCode(f.objet);
            const metierCfg = METIER_BADGE_CONFIG[metierCode];

            return (
              <div
                key={f.id}
                className={`flex flex-col justify-between rounded-2xl border bg-[#18181b] p-4.5 shadow-md transition-all ${f.statut === "envoyee" && f.echeance && new Date(f.echeance) < new Date() ? "border-rose-500/60 hover:border-rose-400 bg-rose-950/10" : "border-[#27272a] hover:border-red-600/60 hover:bg-[#18181b]"}`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-gray-300">{f.numero}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${metierCfg.badgeClass}`}>
                          {metierCfg.label}
                        </span>
                        {f.type_facture !== "totale" && (
                          <span className="rounded-full bg-red-600/15 border border-red-600/40 px-2 py-0.5 text-2xs font-bold uppercase text-gray-400">
                            {f.type_facture}
                          </span>
                        )}
                        {aRetenue && (
                          <span className="rounded-full bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-2xs font-bold text-amber-300">
                            Retenue {f.retenue_garantie_pct ?? 5} %
                          </span>
                        )}
                        <span className="text-xs text-gray-500">· {new Date(f.date_emission).toLocaleDateString("fr-FR")}</span>
                      </div>
                      <h2 className="text-base font-bold text-white mt-0.5">{nomClient}</h2>
                      {f.objet && <p className="text-xs text-gray-400 line-clamp-1">{f.objet}</p>}
                    </div>

                    <select
                      value={f.statut}
                      disabled={f.statut === "annulee"}
                      onChange={(e) => changerStatut(f, e.target.value)}
                      className={`rounded-xl border px-2.5 py-1 text-xs font-bold uppercase tracking-wider focus:outline-none disabled:opacity-60 ${
                        f.statut === "payee"
                          ? "border-[#27272a] bg-white/5 text-gray-400"
                          : f.statut === "annulee"
                          ? "border-rose-500/30 bg-rose-950/20 text-rose-300"
                          : f.statut === "envoyee"
                          ? "border-[#27272a] bg-white/5 text-gray-400"
                          : "border-slate-600 bg-transparent text-gray-300"
                      }`}
                      aria-label="Statut de la facture"
                    >
                      <option value="brouillon" className="bg-transparent text-white">Brouillon</option>
                      <option value="en_attente" className="bg-transparent text-white">En attente</option>
                      <option value="envoyee" className="bg-transparent text-white">Envoyée</option>
                      <option value="emise" className="bg-transparent text-white">Émise</option>
                      <option value="payee" className="bg-transparent text-white">Payée</option>
                      <option value="annulee" className="bg-transparent text-white">Annulée</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-transparent p-2.5 border border-[#27272a]">
                    <div>
                      <p className="text-2xs uppercase tracking-wide text-gray-500">Montant HT</p>
                      <p className="text-xs font-semibold text-gray-300">{fmtEuro(ht)}</p>
                    </div>
                    {aRetenue && (
                      <div className="text-center">
                        <p className="text-2xs uppercase tracking-wide text-amber-500">Retenue 5% TTC</p>
                        <p className="text-xs font-semibold text-amber-400 font-mono">
                          -{fmtEuro(f.montant_retenue_ttc ?? 0)}
                        </p>
                      </div>
                    )}
                    <div className="text-right">
                      <p className="text-2xs uppercase tracking-wide text-gray-500">
                        {aRetenue ? "Net à Payer TTC" : `Total TTC (${f.tva_pct}%)`}
                      </p>
                      <p className="text-sm font-bold text-gray-100 font-mono">
                        {fmtEuro(netAPayer)}
                      </p>
                    </div>
                  </div>
                  {f.type_facture !== "avoir" && f.statut !== "annulee" && soldeFacture.total_regle_ttc > 0 && (
                    <div className="flex items-center justify-between rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-1.5 text-[11px]">
                      <span className="text-emerald-300 font-semibold">
                        Déjà réglé : <span className="font-mono">{fmtEuro(soldeFacture.total_regle_ttc)}</span>
                      </span>
                      <span className="text-amber-200 font-bold">
                        Reste à encaisser : <span className="font-mono">{fmtEuro(soldeFacture.reste_a_encaisser_ttc)}</span>
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#27272a] pt-3">
                  <button
                    onClick={() => setApercu(f)}
                    className="rounded-xl border border-slate-600 bg-transparent px-3 py-1.5 text-xs font-semibold text-gray-300 hover:bg-[#18181b] flex items-center gap-1"
                  >
                    👁️ Aperçu Facture
                  </button>

                  <div className="flex items-center gap-2">
                    {f.statut !== "annulee" && f.statut !== "payee" && f.type_facture !== "avoir" && (
                      <button
                        onClick={() => ouvrirModalReglement(f)}
                        className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                        title="Enregistrer un règlement partiel ou total"
                      >
                        💶 Règlement
                      </button>
                    )}
                    {f.statut !== "brouillon" && f.statut !== "annulee" && f.type_facture !== "avoir" && (
                      <button
                        onClick={() => ouvrirModalAvoir(f)}
                        className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors"
                        title="Émettre un avoir total ou partiel (conformité comptable)"
                      >
                        ↩️ Émettre un avoir
                      </button>
                    )}
                    {f.statut === "brouillon" && (
                      <button
                        onClick={() => supprimerFacture(f)}
                        className="text-xs text-gray-500 hover:text-red-400 p-1.5 transition-colors"
                        aria-label="Supprimer la facture"
                        title="Supprimer la facture"
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* FAB (+) */}
      <FloatingActionButton
        onClick={() => setModalOuvert(true)}
        aria-label="Créer une facture"
      >
        <span className="text-2xl font-bold leading-none">+</span>
      </FloatingActionButton>

      {modalOuvert && (
        <div
          className="fixed inset-0 z-[210] pt-48 flex items-center justify-center p-4 pb-28 bg-black/80 backdrop-blur-sm"
          onClick={() => setModalOuvert(false)}
        >
          <form
            onSubmit={creerFacture}
            onClick={(e) => e.stopPropagation()}
            className="bg-[#18181b] w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl border border-[#27272a] shadow-2xl animate-in fade-in"
          >
            <div className="flex items-center justify-between border-b border-[#27272a] p-4 shrink-0">
              <h2 className="text-base font-bold text-white">Nouvelle Facture</h2>
              <button type="button" onClick={() => setModalOuvert(false)} className="rounded-lg p-1.5 text-gray-400 hover:bg-[#18181b] hover:text-white" aria-label="Fermer">
                ✕
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 flex flex-col gap-4">
              {devisAcceptes.length > 0 && (
                <select
                  value={depuisDevis}
                  onChange={(e) => chargerDepuisDevis(e.target.value)}
                  className="w-full rounded-xl border border-slate-600 bg-transparent px-3.5 py-2.5 text-xs text-white focus:border-red-600 focus:outline-none"
                  aria-label="Créer depuis un devis accepté"
                >
                  <option value="">-- Créer depuis un devis accepté (optionnel) --</option>
                  {devisAcceptes.filter(d => !d.is_avenant).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.numero} — {d.objet}
                    </option>
                  ))}
                </select>
              )}

              {totalDevisHT !== null && dejaFactureHT !== null && (
                <div className="flex items-center justify-between rounded-xl border border-red-700/30 bg-red-700/10 p-3 text-xs">
                  <div>
                    <p className="text-gray-300">
                      Total devis HT : <span className="font-semibold text-white">{fmtEuro(totalDevisHT)}</span>
                    </p>
                    <p className="text-gray-300">
                      Déjà facturé HT : <span className="font-semibold text-white">{fmtEuro(dejaFactureHT)}</span>
                    </p>
                    <p className="text-gray-300">
                      Reste à facturer :{" "}
                      <span className="font-semibold text-gray-400">
                        {fmtEuro(Math.max(0, totalDevisHT - dejaFactureHT))}
                      </span>
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => remplirAcompte(30)}
                      className="rounded-xl bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-600"
                    >
                      ⚡ Acompte 30%
                    </button>
                    <button
                      type="button"
                      onClick={remplirSolde}
                      className="rounded-xl bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-600"
                    >
                      ⚡ Remplir solde
                    </button>
                  </div>
                </div>
              )}

              <select
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-600 bg-transparent px-3.5 py-2.5 text-xs text-white focus:border-red-600 focus:outline-none"
                aria-label="Client"
              >
                <option value="">-- Choisir un client --</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.societe ? `${c.societe} (${c.nom})` : c.nom}
                  </option>
                ))}
              </select>

              <input
                value={objet}
                onChange={(e) => setObjet(e.target.value)}
                placeholder="Objet"
                className="w-full rounded-xl border border-slate-600 bg-transparent px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-red-600 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  value={adresseChantier}
                  onChange={(e) => setAdresseChantier(e.target.value)}
                  placeholder="Adresse du chantier"
                  className="rounded-xl border border-slate-600 bg-transparent px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-red-600 focus:outline-none"
                />
                <input
                  value={typeTravaux}
                  onChange={(e) => setTypeTravaux(e.target.value)}
                  placeholder="Type de travaux"
                  className="rounded-xl border border-slate-600 bg-transparent px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-red-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="chp-echeance" className="text-3xs font-semibold uppercase text-gray-400">Échéance</label>
                  <input id="chp-echeance"
                    type="date"
                    value={echeance}
                    onChange={(e) => setEcheance(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="chp-tva" className="text-3xs font-semibold uppercase text-gray-400">TVA (%)</label>
                  <input id="chp-tva"
                    type="number"
                    step="0.1"
                    disabled={autoliquidationTva}
                    value={autoliquidationTva ? 0 : tva}
                    onChange={(e) => setTva(parseFloat(e.target.value) || 0)}
                    className="mt-1 w-full rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[#27272a] bg-white/[0.03] p-3">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-amber-200">
                  <input
                    type="checkbox"
                    checked={autoliquidationTva}
                    onChange={(e) => {
                      const coche = e.target.checked;
                      setAutoliquidationTva(coche);
                      if (coche) setTva(0);
                      else if (tva === 0) setTva(10);
                    }}
                    className="rounded border-slate-600 text-amber-500 focus:ring-amber-500"
                  />
                  <span>Sous-traitance — Autoliquidation de TVA</span>
                </label>
                <div>
                  <input
                    value={sirenClient}
                    onChange={(e) => setSirenClient(e.target.value)}
                    placeholder="SIREN client (B2B, optionnel — 9 chiffres)"
                    maxLength={20}
                    className="w-full rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-xs text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="chp-type-de-facture" className="text-3xs font-semibold uppercase text-gray-400">Type de facture</label>
                <select id="chp-type-de-facture"
                  value={typeFacture}
                  onChange={(e) => setTypeFacture(e.target.value as typeof typeFacture)}
                  className="mt-1 w-full rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
                >
                  <option value="totale">Totale</option>
                  <option value="acompte">Acompte</option>
                  <option value="solde">Solde</option>
                </select>
              </div>

              <div className="space-y-2">
                <p className="text-3xs font-semibold uppercase tracking-wide text-gray-400">Lignes de prestation</p>
                {lignes.map((l, i) => (
                  <div key={i} className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                    <input
                      value={l.designation}
                      onChange={(e) => updateLigne(i, { designation: e.target.value })}
                      placeholder="Désignation"
                      className="min-w-0 col-span-2 sm:col-span-4 rounded-xl border border-slate-600 bg-transparent px-2.5 py-2 text-xs text-white"
                    />
                    <input
                      type="number"
                      value={l.qte}
                      onChange={(e) => updateLigne(i, { qte: parseFloat(e.target.value) || 0 })}
                      placeholder="Qté"
                      className="min-w-0 col-span-1 sm:col-span-2 rounded-xl border border-slate-600 bg-transparent px-2.5 py-2 text-xs text-white"
                    />
                    <input
                      value={l.unite}
                      onChange={(e) => updateLigne(i, { unite: e.target.value })}
                      placeholder="Unité"
                      className="min-w-0 col-span-1 sm:col-span-2 rounded-xl border border-slate-600 bg-transparent px-2.5 py-2 text-xs text-white"
                    />
                    <input
                      type="number"
                      value={l.pu_ht}
                      onChange={(e) => updateLigne(i, { pu_ht: parseFloat(e.target.value) || 0 })}
                      placeholder="PU HT"
                      className="min-w-0 col-span-1 sm:col-span-3 rounded-xl border border-slate-600 bg-transparent px-2.5 py-2 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => supprimerLigne(i)}
                      className="col-span-1 text-gray-500 hover:text-red-400 font-bold"
                      aria-label="Supprimer la ligne"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={ajouterLigne}
                    className="rounded-xl border border-slate-600 bg-transparent px-3 py-1.5 text-xs font-semibold text-gray-200 hover:bg-[#18181b]"
                  >
                    + Ajouter une ligne vierge
                  </button>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      insererDepuisCatalogue(e.target.value);
                      e.target.value = "";
                    }}
                    className="flex-1 rounded-xl border border-red-600/50 bg-transparent px-3 py-1.5 text-xs text-gray-400 font-medium hover:border-[#3f3f46]"
                    aria-label="Insérer un ouvrage depuis le catalogue standard"
                  >
                    <option value="" disabled>
                      📦 + Insérer un ouvrage depuis le catalogue standard...
                    </option>
                    {catalogue.map((ouv) => (
                      <option key={ouv.id} value={ouv.id}>
                        [{ouv.famille_label}] {ouv.designation} ({fmtEuro(ouv.pu_ht)}/{ouv.unite})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Option Retenue de Garantie (Loi n° 71-584) */}
              <div className="rounded-xl border border-[#27272a] bg-white/5 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-white">
                    <input
                      type="checkbox"
                      checked={appliquerRetenue}
                      onChange={(e) => setAppliquerRetenue(e.target.checked)}
                      className="rounded border-slate-600 text-red-600 focus:ring-red-600"
                    />
                    <span>Appliquer la retenue de garantie légale (5 % BTP — Loi 1971)</span>
                  </label>
                  {appliquerRetenue && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <label className="text-2xs text-gray-400">Taux :</label>
                      <input
                        type="number"
                        min="0"
                        max="5"
                        step="0.1"
                        value={tauxRetenue}
                        onChange={(e) => setTauxRetenue(Math.min(5, Math.max(0, parseFloat(e.target.value) || 0)))}
                        className="w-16 rounded-lg border border-slate-600 bg-transparent px-2 py-1 text-xs text-white text-right font-mono"
                      />
                      <span className="text-gray-300 font-bold">%</span>
                    </div>
                  )}
                </div>

                {/* Synthèse financière calculée par le moteur officiel */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-[#27272a] text-2xs">
                  <div>
                    <span className="text-gray-500 block">Total HT :</span>
                    <span className="font-mono font-bold text-gray-300">{fmtEuro(calculFacture.total_ht)}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Total TVA :</span>
                    <span className="font-mono font-bold text-gray-300">{fmtEuro(calculFacture.total_tva)}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Total TTC :</span>
                    <span className="font-mono font-bold text-gray-300">{fmtEuro(calculFacture.total_ttc)}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-gray-400 block font-semibold">
                      {appliquerRetenue ? "Net à Payer TTC :" : "Total Net :"}
                    </span>
                    <span className="font-mono font-black text-xs text-amber-400">
                      {fmtEuro(calculFacture.net_a_payer_ttc)}
                    </span>
                    {appliquerRetenue && calculFacture.montant_retenue_ttc > 0 && (
                      <span className="block text-3xs text-amber-500/80">
                        (Retenue 5% : -{fmtEuro(calculFacture.montant_retenue_ttc)})
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-[#27272a] flex justify-end gap-3 mt-auto shrink-0 bg-[#18181b] rounded-b-xl z-10">
              <button
                type="button"
                onClick={() => setModalOuvert(false)}
                className="rounded-xl border border-slate-600 bg-[#18181b] px-4 py-2.5 text-xs font-semibold text-gray-300 hover:bg-[#18181b]"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-red-700 shadow-md"
              >
                Générer la Facture
              </button>
            </div>
          </form>
        </div>
      )}

      {factureReglement && (
        <div
          className="fixed inset-0 z-[210] pt-48 flex items-center justify-center p-4 pb-28 bg-black/80 backdrop-blur-sm"
          onClick={() => setFactureReglement(null)}
        >
          <form
            onSubmit={enregistrerReglement}
            onClick={(e) => e.stopPropagation()}
            className="bg-[#18181b] w-full max-w-lg max-h-[85vh] flex flex-col rounded-xl border border-[#27272a] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#27272a] p-4">
              <div>
                <h2 className="text-base font-bold text-white">
                  Règlements — {factureReglement.numero}
                </h2>
                <p className="text-xs text-gray-400">
                  Enregistrer un encaissement partiel ou solder la facture
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFactureReglement(null)}
                className="rounded-lg p-1.5 text-gray-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4">
              {(reglementsParFacture[factureReglement.id] || []).length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-[#27272a] bg-white/[0.03] p-3">
                  <p className="text-3xs font-semibold uppercase text-gray-400">
                    Règlements déjà enregistrés
                  </p>
                  {(reglementsParFacture[factureReglement.id] || []).map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between text-xs text-gray-200 border-b border-[#27272a] pb-1 last:border-0 last:pb-0"
                    >
                      <span>
                        {new Date(r.date_reglement).toLocaleDateString("fr-FR")} · {r.mode_paiement}
                        {r.reference ? ` (${r.reference})` : ""}
                      </span>
                      <span className="font-mono font-bold text-emerald-300">
                        {fmtEuro(r.montant_ttc)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-3xs font-semibold uppercase text-gray-400">
                    Montant TTC (€)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={montantReglement}
                    onChange={(e) => setMontantReglement(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-3xs font-semibold uppercase text-gray-400">
                    Date de règlement
                  </label>
                  <input
                    type="date"
                    required
                    value={dateReglement}
                    onChange={(e) => setDateReglement(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-3xs font-semibold uppercase text-gray-400">
                    Mode de paiement
                  </label>
                  <select
                    value={modePaiement}
                    onChange={(e) => setModePaiement(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-600 bg-[#18181b] px-3 py-2 text-xs text-white focus:border-red-600 focus:outline-none"
                  >
                    <option value="virement">Virement bancaire</option>
                    <option value="cheque">Chèque</option>
                    <option value="cb">Carte bancaire</option>
                    <option value="especes">Espèces</option>
                  </select>
                </div>
                <div>
                  <label className="text-3xs font-semibold uppercase text-gray-400">
                    Référence (optionnel)
                  </label>
                  <input
                    value={referenceReglement}
                    onChange={(e) => setReferenceReglement(e.target.value)}
                    placeholder="Ex: VIR-2026-04"
                    className="mt-1 w-full rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-xs text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#27272a] p-4">
              <button
                type="button"
                onClick={() => setFactureReglement(null)}
                className="rounded-xl border border-slate-600 px-4 py-2 text-xs font-semibold text-gray-300"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={enregistrementEnCours}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {enregistrementEnCours ? "Enregistrement..." : "Enregistrer le règlement"}
              </button>
            </div>
          </form>
        </div>
      )}

      {avoirCible && (
        <div
          className="fixed inset-0 z-[210] flex items-center justify-center bg-black/75 p-4"
          onClick={() => !avoirEnCours && setAvoirCible(null)}
        >
          <form
            onSubmit={soumettreAvoir}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[#27272a] bg-[#18181b] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#27272a] p-4">
              <div>
                <h2 className="text-sm font-bold text-white">
                  Émettre un avoir — {avoirCible.numero}
                </h2>
                <p className="text-xs text-[#a1a1aa]">
                  Facture du {new Date(avoirCible.date_emission).toLocaleDateString("fr-FR")} · Reste à devoir :{" "}
                  <span className="font-semibold text-amber-300">
                    {fmtEuro(getResteADevoirPourFacture(avoirCible))}
                  </span>
                </p>
              </div>
              <button
                type="button"
                disabled={avoirEnCours}
                onClick={() => setAvoirCible(null)}
                className="rounded-lg px-2 py-1 text-xs text-[#a1a1aa] hover:bg-[#27272a]"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 p-4">
              <div>
                <label className="text-3xs font-semibold uppercase text-[#a1a1aa]">
                  Type d&apos;avoir
                </label>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "total", label: "Annulation totale" },
                      { id: "partiel_montant", label: "Partiel (€ TTC)" },
                      { id: "partiel_pourcentage", label: "Partiel (%)" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setAvoirMode(opt.id);
                        setAvoirErreur(null);
                      }}
                      className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                        avoirMode === opt.id
                          ? "border-amber-500/60 bg-amber-500/15 text-amber-300"
                          : "border-[#3f3f46] bg-[#27272a] text-gray-300 hover:bg-[#3f3f46]/40"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {avoirMode === "total" && (
                  <p className="mt-1.5 text-xs text-amber-300/90">
                    La facture initiale passera automatiquement au statut « Annulée ».
                  </p>
                )}
              </div>

              {avoirMode === "partiel_montant" && (
                <div>
                  <label className="text-3xs font-semibold uppercase text-[#a1a1aa]">
                    Montant de l&apos;avoir TTC (€) — max{" "}
                    {fmtEuro(getResteADevoirPourFacture(avoirCible))}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={getResteADevoirPourFacture(avoirCible)}
                    required
                    value={avoirMontantTtc}
                    onChange={(e) => setAvoirMontantTtc(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
              )}

              {avoirMode === "partiel_pourcentage" && (
                <div>
                  <label className="text-3xs font-semibold uppercase text-[#a1a1aa]">
                    Pourcentage de la facture (%)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="100"
                    required
                    value={avoirPourcentage}
                    onChange={(e) => setAvoirPourcentage(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="text-3xs font-semibold uppercase text-[#a1a1aa]">
                  Motif de l&apos;avoir (obligatoire)
                </label>
                <textarea
                  rows={2}
                  required
                  value={avoirMotif}
                  onChange={(e) => setAvoirMotif(e.target.value)}
                  placeholder="Ex: Remise commerciale suite à retard de livraison, erreur de facturation..."
                  className="mt-1 w-full rounded-xl border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs text-white placeholder:text-[#a1a1aa] focus:border-amber-500 focus:outline-none"
                />
              </div>

              {avoirErreur && (
                <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {avoirErreur}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#27272a] p-4">
              <button
                type="button"
                disabled={avoirEnCours}
                onClick={() => setAvoirCible(null)}
                className="rounded-xl border border-[#3f3f46] bg-[#27272a] px-4 py-2 text-xs font-semibold text-gray-300"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={avoirEnCours}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-50"
              >
                {avoirEnCours ? "Émission en cours..." : "Émettre l'avoir"}
              </button>
            </div>
          </form>
        </div>
      )}

      {apercu && entreprise && (
        <div
          className="fixed inset-0 z-[210] pt-48 overflow-y-auto bg-black/70 p-4"
          onClick={() => { setApercu(null); setModeSignature(false); setSignatureData(null); }}
        >
          <div className="mx-auto max-w-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex justify-end gap-2 print:hidden">
              <button
                onClick={() => setModeSignature(true)}
                className="flex items-center gap-1.5 rounded-xl bg-red-600 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-red-600/10 hover:bg-red-600 transition-all"
              >
                <PenTool className="h-4 w-4" /> Faire signer
              </button>
              <button
                onClick={imprimer}
                className="flex items-center gap-1.5 rounded-xl bg-red-600 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-red-600/10 hover:bg-red-700 transition-all"
              >
                <span>🖨️</span> Imprimer / Exporter PDF
              </button>
              <button
                onClick={() => { setApercu(null); setModeSignature(false); setSignatureData(null); }}
                className="rounded-xl border border-slate-600 bg-[#18181b] px-4 py-2 text-xs font-semibold text-gray-300 hover:bg-[#18181b]"
              >
                Fermer
              </button>
            </div>
            <DocumentPDF
              doc={(() => {
                const origine = apercu.facture_origine_id
                  ? factures.find((x) => x.id === apercu.facture_origine_id)
                  : undefined;
                const detailsAvoir =
                  apercu.type_facture === "avoir"
                    ? extraireDetailsAvoirDepuisObjet(apercu.objet)
                    : { reference: null, motif: null };
                return {
                  kind: "facture" as const,
                  numero: apercu.numero,
                  statut: apercu.statut,
                  date_emission: apercu.date_emission,
                  echeance: apercu.echeance,
                  objet: apercu.objet,
                  adresse_chantier: apercu.adresse_chantier,
                  type_travaux: apercu.type_travaux,
                  lignes: apercu.lignes,
                  tva_pct: apercu.tva_pct,
                  type_facture: apercu.type_facture,
                  facture_origine_numero: origine?.numero ?? null,
                  facture_origine_date: origine?.date_emission ?? null,
                  motif_avoir: detailsAvoir.motif,
                  autoliquidation_tva: apercu.autoliquidation_tva,
                  siren_client: apercu.siren_client,
                  retenue_garantie_pct: apercu.retenue_garantie_pct,
                  montant_retenue_ht: apercu.montant_retenue_ht,
                  montant_retenue_ttc: apercu.montant_retenue_ttc,
                  net_a_payer_ttc: apercu.net_a_payer_ttc,
                  total_regle_ttc: calculerSoldeRestantDu(
                    apercu.net_a_payer_ttc ?? 0,
                    reglementsParFacture[apercu.id] || []
                  ).total_regle_ttc,
                  reste_a_encaisser_ttc: calculerSoldeRestantDu(
                    apercu.net_a_payer_ttc ?? 0,
                    reglementsParFacture[apercu.id] || []
                  ).reste_a_encaisser_ttc,
                };
              })()}
              entreprise={entreprise}
              client={
                apercu.clients ?? {
                  nom: "Client inconnu",
                  societe: null,
                  adresse_facturation: null,
                  code_postal: null,
                  ville: null,
                  tel: null,
                  email: null,
                }
              }
            />

            {modeSignature && (
              <div className="mt-4 bg-[#18181b] border border-slate-600 rounded-2xl p-6 space-y-4 print:hidden">
                <h3 className="text-sm font-bold text-gray-200">✍️ Signature de la facture (Acquittée)</h3>
                <SignaturePad
                  label="Signature"
                  signerName={apercu.clients?.nom || ""}
                  onChange={(img) =>
                    setSignatureData(img ? { image: img, nom: apercu.clients?.nom || "" } : null)
                  }
                />
                <div className="flex gap-3 pt-2">
                  <button
                    disabled={!signatureData}
                    onClick={async () => {
                      await supabase
                        .from("factures")
                        .update({ statut: "payee" })
                        .eq("id", apercu.id);
                      setApercu(null);
                      setModeSignature(false);
                      setSignatureData(null);
                      fetchTout();
                    }}
                    className="rounded-xl bg-red-600 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-red-600/10 hover:bg-red-600 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Marquer comme Payée
                  </button>
                  <button
                    onClick={() => setModeSignature(false)}
                    className="rounded-xl border border-slate-600 bg-[#18181b] px-4 py-2 text-xs font-semibold text-gray-300 hover:bg-[#18181b] transition-all"
                  >
                    Annuler
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
