"use client";

interface SpeechRecognitionLike {
  lang: string;
  start: () => void;
  onresult: ((event: { results: Array<{ [key: number]: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { calculerAidesITE, ProfilRevenu, extraireCodePostal } from "@/lib/primesCalcul";
import { fmtEuro } from "@/lib/financeCalculs";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import type { TablesInsert } from "@/types/supabase";
import {
  estContexteOssature,
  GAMME_MATERIAU_CONFIG,
  getGammeLibellesContextuels,
  normaliserGammeMateriau,
  type GammeMateriau,
} from "@/types/catalogue";
import {
  chantierIdDepuisRecherche,
  planPreselectionDevis,
} from "@/lib/devisPreselection";
import {
  calculerDevis,
  construireLignesDeductionFacturesAnterieures,
  CoutType,
} from "@/lib/devisCalcul";
import {
  type ModeRemise,
  construireLignesRemise,
  extraireResumeRemise,
  construireLignesAcompteDevis,
} from "@/lib/remiseCalculs";
import {
  calculerRetenueFacture,
  type LigneFacturation,
} from "@/lib/retenueCalculs";
import {
  calculerCapaciteFacturationDevis,
  construireLignesSituationDifferentielle,
  type CapaciteFacturationDevis,
} from "@/lib/facturationDevisCalculs";
import {
  calculerTerrasse,
  convertirChiffrageTerrasseEnLignesDevis,
} from "@/lib/terrasse/calculs";
import { chargerCadencesTempsPose } from "@/lib/tempsPoseCalcul";
import {
  CLE_PREFILL_DEVIS_V2,
  convertirQuantitatifEnLignesDevis,
  type MetierBna,
  type QuantitatifExportable,
} from "@/lib/quantitatifs/types";
import {
  METIER_BADGE_CONFIG,
  normaliserMetierCode,
  type MetierFiltre,
} from "@/lib/metierBadge";
import type {
  ChantierTerrasseConfig,
  ChantierTerrasseReservation,
} from "@/lib/terrasse/types";
import {
  MATERIAU_STRUCTUREL_DEFAUT,
  MOYEN_ACCES_DEFAUT,
  ZONE_VENT_DEFAUT,
} from "@/lib/chantierDefaults";
import DocumentPDF, { DocumentData } from "@/components/DocumentPDF";
import { prochainNumero, prochainNumeroDevis, prochainNumeroFacture } from "@/lib/numerotationDocuments";
import { resoudreContexteEntreprise } from "@/lib/contexteEntreprise";
import { calculerBesoinsBardage } from "@/lib/bardage/poseCalcul";
import SignaturePad from "@/components/SignaturePad";
import { PenTool, Sparkles, Loader2 } from "lucide-react";
import { Surface } from '@/components/ui/Surface';
import { FloatingActionButton } from '@/components/ui/FloatingActionButton';

type CatalogueOuvrage = {
  id: string;
  famille_label: string;
  designation: string;
  description: string;
  designation_devis?: string;
  code_ral?: string;
  unite: string;
  pu_ht: number;
  pu_revient?: number | null;
  gamme_qualite?: GammeMateriau | null;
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

type Ligne = {
  designation: string;
  description?: string;
  qte: number | null;
  unite: string;
  pu_ht: number | null;
  catalogue_id: string | null;
  pu_revient?: number | null;
  type_cout?: CoutType | null;
  gamme_qualite?: GammeMateriau;
  a_chiffrer: boolean;
  justification?: string;
  confiance?: number;
  zone_id?: string | null;
  tva_pct?: number | null;
  type_ligne?: "standard" | "frais_deplacement" | "remise" | null;
  remise_mode?: "pourcentage" | "montant_ht" | null;
  remise_valeur?: number | null;
};

type Devis = {
  id: string;
  numero: string;
  client_id: string;
  objet: string | null;
  adresse_chantier: string | null;
  type_travaux: string | null;
  date_emission: string;
  validite_jours: number | null;
  statut: string;
  lignes: Ligne[];
  tva_pct: number;
  autoliquidation_tva?: boolean;
  siren_client?: string | null;
  delai_jours: number | null;
  acompte_pct: number | null;
  retenue_garantie_pct?: number | null;
  chantier_id: string | null;
  surface_m2?: number | null;
  total_ht?: number | null;
  cout_matiere_ht?: number | null;
  cout_main_oeuvre_ht?: number | null;
  marge_ht?: number | null;
  marge_pct?: number | null;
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

const LIGNE_VIDE: Ligne = {
  designation: "",
  description: "",
  qte: null,
  unite: "forfait",
  pu_ht: null,
  catalogue_id: null,
  pu_revient: null,
  type_cout: null,
  a_chiffrer: false,
};

// O3-B8 : le claim `app_metadata.entreprise_id` doit être un UUID avant d'être
// recopié dans une colonne `uuid`. Le retour est un PRÉDICAT DE TYPE
// (`value is string`) : c'est ce qui fait rétrécir `string | null` en `string`
// après l'appel, et donc exige `entreprise_id: string` dans l'insert chantiers
// SANS assertion `as` — le cast `Omit<TablesInsert<…>, "entreprise_id">` a été
// supprimé. Cf. le même garde-fou dans app/bureau/fournisseurs/page.tsx (N9).
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function estUuid(value: string | null): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function DevisContenu() {
  const searchParams = useSearchParams();
  const [devis, setDevis] = useState<Devis[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueOuvrage[]>([]);
  const [entreprise, setEntreprise] = useState<Entreprise | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOuvert, setModalOuvert] = useState(false);
  const [devisToBill, setDevisToBill] = useState<Devis | null>(null);
  const [billType, setBillType] = useState<"acompte" | "situation" | "totale">("acompte");
  const [billPct, setBillPct] = useState<number>(30);
  const [capaciteFacturation, setCapaciteFacturation] = useState<CapaciteFacturationDevis | null>(null);
  const [apercu, setApercu] = useState<Devis | null>(null);
  const [modeSignature, setModeSignature] = useState(false);
  const [signatureData, setSignatureData] = useState<{ image: string; nom: string } | null>(null);

  // Modale de conversion Devis -> Chantier avec qualification explicite du métier
  const [devisToConvert, setDevisToConvert] = useState<Devis | null>(null);
  const [metierConversion, setMetierConversion] = useState<MetierBna>("bardage");
  const [metierFilter, setMetierFilter] = useState<MetierFiltre>("tous");
  const [conversionEnCours, setConversionEnCours] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function afficherToast(message: string) {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }

  const [clientId, setClientId] = useState("");
  const [chantierId, setChantierId] = useState("");
  const [chantiersClient, setChantiersClient] = useState<{id: string; nom: string | null; code_acces: string | null; adresse_chantier: string | null; surface_m2?: number | null}[]>([]);
  const [objet, setObjet] = useState("");
  const [adresseChantier, setAdresseChantier] = useState("");
  const [typeTravaux, setTypeTravaux] = useState("");
  const [validite, setValidite] = useState(90);
  const [delai, setDelai] = useState(15);
  const [acompte, setAcompte] = useState(30);
  const [retenueGarantie, setRetenueGarantie] = useState(0);
  const [tva, setTva] = useState(10);
  const [autoliquidationTva, setAutoliquidationTva] = useState(false);
  const [sirenClient, setSirenClient] = useState("");
  const [lignes, setLignes] = useState<Ligne[]>([{ ...LIGNE_VIDE }]);
  const [remiseMode, setRemiseMode] = useState<ModeRemise>("aucune");
  const [remiseValeur, setRemiseValeur] = useState("");
  const [remiseLibelle, setRemiseLibelle] = useState("Remise commerciale");
  const [devisEnEditionId, setDevisEnEditionId] = useState<string | null>(null);
  const [profilRevenu, setProfilRevenu] = useState<ProfilRevenu>("aucun");
  const [promptIA, setPromptIA] = useState("");
  const [surfacePonctuelle, setSurfacePonctuelle] = useState("");
  const [genererIAEnCours, setGenererIAEnCours] = useState(false);
  const [ecouteEnCours, setEcouteEnCours] = useState(false);

  async function fetchTout() {
    setLoading(true);
    const [devisRes, clientsRes, settingsRes, catRes] = await Promise.all([

      supabase
        .from("devis")
        .select("*, clients(*)")
        .order("created_at", { ascending: false }),
      supabase.from("clients").select("*").order("nom"),
      supabase.from("entreprise_settings").select("*").eq("id", 1).single(),
      supabase.from("catalogue_ouvrages").select("*").order("designation"),
    ]);
    if (devisRes.error) console.error(devisRes.error);
    else setDevis(devisRes.data as unknown as Devis[]);
    if (clientsRes.data) setClients(clientsRes.data as Client[]);
    if (catRes && catRes.data) setCatalogue(catRes.data as CatalogueOuvrage[]);
    if (settingsRes.data) setEntreprise(settingsRes.data as Entreprise);
    setLoading(false);
  }

  useEffect(() => {
    fetchTout();
  }, []);

  useEffect(() => {
    if (modalOuvert) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [modalOuvert]);

  // ── Présélection « Générer un devis » (arrivée avec ?chantier_id=…) ──
  // Exécuté UNE fois au montage. Ne déclenche aucun calcul de quantités :
  // récupère uniquement le client du chantier, charge ses chantiers et ouvre
  // la modale. Sans chantier_id → aucun effet (comportement actuel) ;
  // ID inexistant/sans client → aucune sélection forcée.
  const preselectionEffectuee = useRef(false);
  const clientIdCourant = useRef("");
  const chantierIdCourant = useRef("");
  useEffect(() => {
    clientIdCourant.current = clientId;
  }, [clientId]);
  useEffect(() => {
    chantierIdCourant.current = chantierId;
  }, [chantierId]);

  useEffect(() => {
    if (preselectionEffectuee.current) return;
    const chantierIdDemande = chantierIdDepuisRecherche(searchParams);
    if (!chantierIdDemande) return;

    let annule = false;
    (async () => {
      const { data: chantier, error } = await supabase
        .from("chantiers")
        .select("id, client_id, nom, code_acces, adresse_chantier, surface_m2")
        .eq("id", chantierIdDemande)
        .maybeSingle();

      if (annule || error || !chantier) return;

      const plan = planPreselectionDevis(
        chantierIdDemande,
        !!(clientIdCourant.current || chantierIdCourant.current),
        chantier,
      );
      if (!plan) return;

      preselectionEffectuee.current = true;
      setClientId(plan.clientId);

      const { data: chantiersDuClient } = await supabase
        .from("chantiers")
        .select("id, nom, code_acces, adresse_chantier, surface_m2")
        .eq("client_id", plan.clientId)
        .order("created_at", { ascending: false });

      if (annule) return;
      if (chantiersDuClient) {
        setChantiersClient(chantiersDuClient as { id: string; nom: string | null; code_acces: string | null; adresse_chantier: string | null; surface_m2?: number | null }[]);
      }
      setChantierId(plan.chantierId);
      if (plan.ouvrirModale) setModalOuvert(true);
    })();

    return () => {
      annule = true;
    };
  }, []);

  useEffect(() => {
    try {
      const brutV2 = localStorage.getItem(CLE_PREFILL_DEVIS_V2);
      if (brutV2) {
        const q = JSON.parse(brutV2) as QuantitatifExportable;
        const lignesConverties = convertirQuantitatifEnLignesDevis(q);
        if (lignesConverties.length > 0) {
          setLignes(lignesConverties as Ligne[]);
          if (q.objet) setObjet(q.objet);
          setTypeTravaux(
            q.metier === "terrasse"
              ? "Terrasse & Platelage"
              : q.metier === "cloture"
              ? "Clôture & Brise-vue"
              : "Bardage & Façade"
          );
          if (typeof q.surface_ou_lineaire === "number" && q.surface_ou_lineaire > 0) {
            setSurfacePonctuelle(String(q.surface_ou_lineaire));
          }
          if (q.chantier_id) {
            setChantierId(q.chantier_id);
          }
          setModalOuvert(true);
        }
        localStorage.removeItem(CLE_PREFILL_DEVIS_V2);
        localStorage.removeItem("bna_prefill_devis_terrasse");
        return;
      }

      const brut = localStorage.getItem("bna_prefill_devis_terrasse");
      if (!brut) return;
      const data = JSON.parse(brut) as {
        objet?: string;
        typeTravaux?: string;
        surfaceM2?: number;
        lignes?: Ligne[];
      };
      if (Array.isArray(data.lignes) && data.lignes.length > 0) {
        setLignes(data.lignes);
        if (data.objet) setObjet(data.objet);
        if (data.typeTravaux) setTypeTravaux(data.typeTravaux);
        if (typeof data.surfaceM2 === "number" && data.surfaceM2 > 0) {
          setSurfacePonctuelle(String(data.surfaceM2));
        }
        setModalOuvert(true);
      }
      localStorage.removeItem("bna_prefill_devis_terrasse");
    } catch (e) {
      console.error("Erreur lecture prefill devis :", e);
    }
  }, []);

  async function importerChiffrageTerrasse(idChantier: string) {
    if (!idChantier) return;
    const { data: terrasseRow, error } = await supabase
      .from("chantier_terrasses")
      .select("*")
      .eq("chantier_id", idChantier)
      .limit(1)
      .maybeSingle();

    if (error || !terrasseRow) {
      afficherToast("Aucune configuration terrasse trouvée pour ce chantier.");
      return;
    }

    const { data: reservationsData } = await supabase
      .from("chantier_terrasse_reservations")
      .select("*")
      .eq("terrasse_id", terrasseRow.id);

    const cadences = await chargerCadencesTempsPose(supabase);
    const resultat = calculerTerrasse(
      terrasseRow as unknown as ChantierTerrasseConfig,
      (reservationsData ?? []) as unknown as ChantierTerrasseReservation[],
      null,
      { inclureMainOeuvre: true, cadences },
    );
    const lignesTerrasse = convertirChiffrageTerrasseEnLignesDevis(resultat);
    if (lignesTerrasse.length > 0) {
      setLignes(lignesTerrasse as Ligne[]);
      if (!objet) {
        setObjet(
          `Terrasse ${resultat.terrasseMobile?.active ? "& Terrasse Mobile " : ""}— ${resultat.surfaceNetteM2} m²`,
        );
      }
      if (!typeTravaux) {
        setTypeTravaux(
          resultat.terrasseMobile?.active
            ? "Terrasse & Terrasse Mobile"
            : "Terrasse & Platelage",
        );
      }
      afficherToast(`✓ Chiffrage terrasse importé (${lignesTerrasse.length} lignes dont main-d'œuvre)`);
    }
  }

  async function importerChiffrageCloture(idChantier: string) {
    if (!idChantier) return;
    const res = await fetch(`/api/chantiers/${idChantier}/cloture`).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !json?.chiffrage?.lignesDevis?.length) {
      afficherToast("Aucun calepinage clôture trouvé pour ce chantier.");
      return;
    }

    const lignesCloture: Ligne[] = (json.chiffrage.lignesDevis as Array<{
      designation: string;
      description?: string;
      qte: number;
      unite: string;
      pu_ht: number;
      pu_revient: number;
      type_cout: "matiere" | "main_oeuvre";
    }>).map((lc) => ({
      designation: lc.designation,
      description: lc.description ?? "",
      qte: lc.qte,
      unite: lc.unite,
      pu_ht: lc.pu_ht,
      catalogue_id: null,
      pu_revient: lc.pu_revient,
      type_cout: lc.type_cout,
      a_chiffrer: false,
    }));

    setLignes(lignesCloture);
    if (!objet) {
      setObjet(`Fourniture et pose clôture — ${json.chiffrage.calepinage?.longueurTotaleMl ?? ""} ml`);
    }
    if (!typeTravaux) {
      setTypeTravaux("Clôture & Brise-vue");
    }
    afficherToast(`✓ Calepinage clôture importé (${lignesCloture.length} lignes)`);
  }

  async function importerChiffrageBardage(idChantier: string) {
    if (!idChantier) return;
    const ch = chantiersClient.find((c) => c.id === idChantier);
    const surf = ch?.surface_m2 && ch.surface_m2 > 0 ? ch.surface_m2 : parseFloat(surfacePonctuelle.replace(",", "."));
    if (!surf || !Number.isFinite(surf) || surf <= 0) {
      afficherToast("Renseignez une surface métrée (m²) pour calculer les besoins bardage.");
      return;
    }
    const besoins = calculerBesoinsBardage(surf);
    const lignesBardage: Ligne[] = [
      {
        designation: `Ossature bois / chevrons bardage (${surf} m²)`,
        description: "Calcul DTU entraxe 60 cm + 5 % pertes/chutes",
        qte: besoins.mlChevrons,
        unite: "ml",
        pu_ht: 12,
        catalogue_id: null,
        pu_revient: 6.5,
        type_cout: "matiere",
        a_chiffrer: false,
      },
      {
        designation: "Équerres de fixation bardage",
        description: "Entraxe vertical 1,20 m (DTU)",
        qte: besoins.nbEquerres,
        unite: "u",
        pu_ht: 3.5,
        catalogue_id: null,
        pu_revient: 1.8,
        type_cout: "matiere",
        a_chiffrer: false,
      },
      {
        designation: "Chevilles d'ancrage et vis autoforeuses",
        description: `${besoins.nbChevilles} chevilles + ${besoins.nbVisAutoForeuses} vis`,
        qte: 1,
        unite: "forfait",
        pu_ht: Math.round((besoins.nbChevilles * 0.45 + besoins.nbVisAutoForeuses * 0.25) * 100) / 100,
        catalogue_id: null,
        pu_revient: Math.round((besoins.nbChevilles * 0.22 + besoins.nbVisAutoForeuses * 0.12) * 100) / 100,
        type_cout: "matiere",
        a_chiffrer: false,
      },
      {
        designation: `Pose bardage et réglages ossature (${surf} m²)`,
        description: "Main-d'œuvre spécialisée bardage",
        qte: surf,
        unite: "m²",
        pu_ht: 45,
        catalogue_id: null,
        pu_revient: 24,
        type_cout: "main_oeuvre",
        a_chiffrer: false,
      },
    ];

    setLignes(lignesBardage);
    if (!objet) setObjet(`Bardage façade — ${surf} m²`);
    if (!typeTravaux) setTypeTravaux("Bardage");
    afficherToast(`✓ Besoins bardage importés (${lignesBardage.length} lignes)`);
  }



  function ajouterLigne() {
    setLignes((l) => [...l, { ...LIGNE_VIDE }]);
  }

  function insererDepuisCatalogue(ouvrageId: string) {
    if (!ouvrageId) return;
    const ouv = catalogue.find((o) => o.id === ouvrageId);
    if (!ouv) return;
    const gammeQualite = normaliserGammeMateriau(ouv.gamme_qualite);
    const puHtSuggere =
      ouv.pu_ht && ouv.pu_ht > 0
        ? ouv.pu_ht
        : ouv.pu_revient && ouv.pu_revient > 0
          ? Math.round(
              ouv.pu_revient *
                GAMME_MATERIAU_CONFIG[gammeQualite].margeCibleDefaut *
                100
            ) / 100
          : ouv.pu_ht;
    setLignes((prev) => {
      return [
        ...prev.filter(
          (l) =>
            l.a_chiffrer ||
            l.designation.trim() ||
            (typeof l.qte === "number" && l.qte > 0) ||
            (typeof l.pu_ht === "number" && l.pu_ht > 0)
        ),
        {
          catalogue_id: ouv.id,
          gamme_qualite: gammeQualite,
          pu_revient: ouv.pu_revient ?? null,
          designation: ouv.designation,
          description: (() => {
            const ctxGamme = estContexteOssature({
              famille: ouv.famille_label,
              designation: ouv.designation,
            });
            const libGamme = getGammeLibellesContextuels(gammeQualite, ctxGamme);
            return [
              ouv.designation_devis || ouv.description,
              ouv.code_ral ? `- Finition : ${ouv.code_ral}` : null,
              `- ${libGamme.prefixDevis} : ${libGamme.labelClient}`,
            ]
              .filter(Boolean)
              .join(" \n");
          })(),
          qte: (() => {
            let surf = parseFloat(surfacePonctuelle.replace(",", "."));
            if (isNaN(surf) || surf <= 0) {
              const terrain = chantiersClient.find(c => c.id === chantierId);
              if (terrain && typeof terrain.surface_m2 === "number" && terrain.surface_m2 > 0) {
                surf = terrain.surface_m2;
              }
            }
            if (surf && surf > 0) {
              const besoins = calculerBesoinsBardage(surf);
              const lowerDesig = (ouv.designation || "").toLowerCase();
              if (lowerDesig.includes("chevron") || ouv.famille_label === "Ossature") {
                if (ouv.unite === "ml") return besoins.mlChevrons;
                if (ouv.unite === "m²") return surf;
              }
              if (lowerDesig.includes("équerre") || lowerDesig.includes("equerre")) return besoins.nbEquerres;
              if (lowerDesig.includes("cheville")) return besoins.nbChevilles;
              if (lowerDesig.includes("vis") && (lowerDesig.includes("auto-foreuse") || lowerDesig.includes("autoforeuse") || lowerDesig.includes("ossature"))) return besoins.nbVisAutoForeuses;
              if (ouv.unite === "m²" || ouv.unite === "m2") return surf;
            }
            return 1;
          })(),
          unite: ouv.unite,
          pu_ht: puHtSuggere,
          a_chiffrer: false,
        },
      ];
    });
  }

  async function creerDevisViergeIA(): Promise<string | null> {
    let numero: string;
    try {
      numero = await prochainNumeroDevis();
    } catch (e) {
      // Aucun repli sur un numéro calculé en JS : la RPC refuse quand le
      // contexte entreprise manque, et c'est cette information qu'il faut
      // remonter. Un « DEV-2026-001 » fabriqué ici masquerait la panne et
      // produirait un doublon silencieux.
      alert("Impossible de numéroter le devis : " + (e as Error).message);
      return null;
    }
    const ponctuelle = parseFloat(surfacePonctuelle.replace(",", "."));
    const lignesNettoyees = lignesAvecRemise.filter(
      (l) =>
        l.a_chiffrer ||
        l.designation.trim() ||
        (typeof l.qte === "number" && l.qte > 0) ||
        (typeof l.pu_ht === "number" && l.pu_ht !== 0)
    );
    const res = await fetch("/api/devis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        numero,
        client_id: clientId,
        chantier_id: chantierId || null,
        objet: objet || null,
        adresse_chantier: adresseChantier || null,
        type_travaux: typeTravaux || null,
        validite_jours: validite,
        delai_jours: delai,
        acompte_pct: acompte,
        retenue_garantie_pct: retenueGarantie,
        tva_pct: tva,
        profil_revenu: profilRevenu,
        surface_m2: Number.isFinite(ponctuelle) && ponctuelle > 0 ? ponctuelle : null,
        lignes: lignesNettoyees,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.error) {
      alert("Erreur lors de la création du devis (IA) : " + (data?.error || "réponse inattendue."));
      return null;
    }
    const id = data && typeof data.id === "string" ? data.id : null;
    if (!id) {
      alert("Le devis a été créé mais son identifiant est illisible. Réessayez.");
      return null;
    }
    return id;
  }

  async function genererLigneIA() {
    if (!promptIA.trim()) return;
    setGenererIAEnCours(true);
    try {
      const ponctuelle = parseFloat(surfacePonctuelle.replace(",", "."));
      const res = await fetch(`/api/ia-devis`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: promptIA,
          chantier_id: chantierId && chantiersClient.length > 0 ? chantierId : undefined,
          surface_m2: Number.isFinite(ponctuelle) && ponctuelle > 0 ? ponctuelle : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Erreur IA");
      }
      setLignes((prev) => {
        const nettes = prev.filter(
          (l) =>
            l.a_chiffrer ||
            l.designation.trim() ||
            (typeof l.qte === "number" && l.qte > 0) ||
            (typeof l.pu_ht === "number" && l.pu_ht > 0)
        );

        let newLignes: Record<string, unknown>[] = [];
        if (Array.isArray(data)) {
          newLignes = data;
        } else if (data && Array.isArray(data.lignes)) {
          newLignes = data.lignes;
        }

        if (newLignes.length === 0) {
          alert("L'IA n'a pas renvoyé de données valides. Réessayez.");
          return prev;
        }

        return [
          ...nettes,
          ...newLignes.map((l: Record<string, unknown>): Ligne => ({
            catalogue_id: typeof l.catalogue_id === "string" && l.catalogue_id ? l.catalogue_id : null,
            designation: (l.designation as string) || "À CHIFFRER",
            description: (l.description as string) || "",
            qte: typeof l.qte === "number" && (l.qte as number) > 0 ? (l.qte as number) : null,
            unite: (l.unite as string) || "forfait",
            pu_ht: typeof l.pu_ht === "number" && (l.pu_ht as number) > 0 ? (l.pu_ht as number) : null,
            a_chiffrer: !!l.a_chiffrer,
            justification: typeof l.justification === "string" && l.justification ? (l.justification as string) : undefined,
            confiance: typeof l.confiance === "number" ? (l.confiance as number) : undefined,
            zone_id: typeof l.zone_id === "string" && l.zone_id ? (l.zone_id as string) : null,
          })),
        ];
      });
      setPromptIA("");
      if (typeof data.nb_a_chiffrer === "number" && data.nb_a_chiffrer > 0) {
        afficherToast(`⚠️ ${data.nb_a_chiffrer} ligne(s) « À CHIFFRER » — hors catalogue ou quantité manquante.`);
      } else {
        afficherToast("✓ Lignes générées depuis le catalogue.");
      }
    } catch (err) {
      alert("Erreur génération IA : " + (err as Error).message);
    } finally {
      setGenererIAEnCours(false);
    }
  }

  function updateLigne(i: number, patch: Partial<Ligne>) {
    setLignes((l) =>
      l.map((ligne, idx) => {
        if (idx !== i) return ligne;
        // Le patron complète une ligne « À CHIFFRER » : elle est alors prise en charge
        // (catalogue ou saisie manuelle selon ce qu'il saisit).
        if (ligne.a_chiffrer) {
          return { ...ligne, ...patch, a_chiffrer: false };
        }
        const touchesPrixOuDesign =
          "designation" in patch || "pu_ht" in patch || "unite" in patch;
        if (touchesPrixOuDesign && ligne.catalogue_id) {
          // Ligne issue du catalogue dont le patron modifie prix / désignation / unité :
          // elle devient manuelle (le prix du catalogue reste la vérité côté IA & route).
          return { ...ligne, ...patch, catalogue_id: null, pu_revient: null, type_cout: null };
        }
        return { ...ligne, ...patch };
      })
    );
  }

  function supprimerLigne(i: number) {
    setLignes((l) => l.filter((_, idx) => idx !== i));
  }

  const lignesHorsRemise = useMemo(
    () => lignes.filter((l) => l.type_ligne !== "remise"),
    [lignes]
  );

  const resultatRemise = useMemo(() => {
    const val = parseFloat(remiseValeur.replace(",", "."));
    return construireLignesRemise({
      lignesBase: lignesHorsRemise,
      mode: remiseMode,
      valeur: Number.isFinite(val) ? val : 0,
      libelle: remiseLibelle,
      tvaDefautPct: autoliquidationTva ? 0 : tva,
      autoliquidationTva,
    });
  }, [lignesHorsRemise, remiseMode, remiseValeur, remiseLibelle, tva, autoliquidationTva]);

  const lignesAvecRemise = useMemo<Ligne[]>(() => {
    if (!resultatRemise.ok || resultatRemise.lignesRemise.length === 0) {
      return lignesHorsRemise;
    }
    const lignesRemiseFormatees: Ligne[] = resultatRemise.lignesRemise.map((lr) => ({
      designation: lr.designation,
      description: lr.description ?? "",
      qte: lr.qte,
      unite: lr.unite,
      pu_ht: lr.pu_ht,
      catalogue_id: null,
      pu_revient: 0,
      type_cout: null,
      a_chiffrer: false,
      tva_pct: lr.tva_pct ?? null,
      type_ligne: "remise",
      remise_mode: lr.remise_mode ?? null,
      remise_valeur: lr.remise_valeur ?? null,
    }));
    return [...lignesHorsRemise, ...lignesRemiseFormatees];
  }, [lignesHorsRemise, resultatRemise]);

  const apercuCalculs = calculerDevis(lignesAvecRemise);
  const resumeRemiseApercu = extraireResumeRemise(lignesAvecRemise);
  const totalHT = apercuCalculs.total_ht;
  const calculsFiscauxApercu = useMemo(
    () =>
      calculerRetenueFacture({
        lignes: lignesAvecRemise as LigneFacturation[],
        retenue_garantie_pct: retenueGarantie,
        tva_defaut_pct: autoliquidationTva ? 0 : tva,
        autoliquidation_tva: autoliquidationTva,
      }),
    [lignesAvecRemise, retenueGarantie, tva, autoliquidationTva]
  );

  function reinitialiserFormulaireDevis() {
    setDevisEnEditionId(null);
    setClientId("");
    setChantierId("");
    setChantiersClient([]);
    setObjet("");
    setAdresseChantier("");
    setTypeTravaux("");
    setValidite(90);
    setDelai(15);
    setAcompte(30);
    setTva(10);
    setAutoliquidationTva(false);
    setSirenClient("");
    setLignes([{ ...LIGNE_VIDE }]);
    setRemiseMode("aucune");
    setRemiseValeur("");
    setRemiseLibelle("Remise commerciale");
    setSurfacePonctuelle("");
    setRetenueGarantie(0);
    setProfilRevenu("aucun");
  }

  function ouvrirCreationDevis() {
    reinitialiserFormulaireDevis();
    setModalOuvert(true);
  }

  async function chargerFormulaireDepuisDevis(d: Devis, editionId: string | null) {
    setDevisEnEditionId(editionId);
    setClientId(d.client_id);
    setChantierId(d.chantier_id ?? "");
    if (d.client_id) {
      const { data } = await supabase
        .from("chantiers")
        .select("id, nom, code_acces, adresse_chantier, surface_m2")
        .eq("client_id", d.client_id)
        .order("created_at", { ascending: false });
      if (data) setChantiersClient(data);
    } else {
      setChantiersClient([]);
    }
    setObjet(editionId ? (d.objet ?? "") : `${d.objet ? `${d.objet} (copie)` : `Copie ${d.numero}`}`);
    setAdresseChantier(d.adresse_chantier ?? "");
    setTypeTravaux(d.type_travaux ?? "");
    setValidite(d.validite_jours ?? 90);
    setDelai(d.delai_jours ?? 15);
    setAcompte(d.acompte_pct ?? 30);
    setRetenueGarantie(Number(d.retenue_garantie_pct ?? 0));
    const auto = Boolean(d.autoliquidation_tva);
    setAutoliquidationTva(auto);
    setTva(auto ? 0 : d.tva_pct);
    setSirenClient(d.siren_client ?? "");
    setSurfacePonctuelle(d.surface_m2 ? String(d.surface_m2) : "");

    const lignesNonRemise = (d.lignes || []).filter((l) => l.type_ligne !== "remise");
    setLignes(lignesNonRemise.length > 0 ? lignesNonRemise : [{ ...LIGNE_VIDE }]);

    const resume = extraireResumeRemise(d.lignes || []);
    if (resume.aRemise) {
      setRemiseMode(resume.mode === "aucune" ? "montant_ht" : resume.mode);
      setRemiseValeur(resume.valeur > 0 ? String(resume.valeur) : String(resume.totalRemiseHt));
      setRemiseLibelle(resume.libelle);
    } else {
      setRemiseMode("aucune");
      setRemiseValeur("");
      setRemiseLibelle("Remise commerciale");
    }

    setModalOuvert(true);
  }

  async function creerDevis(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId) return;

    if (remiseMode !== "aucune" && !resultatRemise.ok) {
      alert(resultatRemise.erreur);
      return;
    }

    let numero: string | undefined;
    if (!devisEnEditionId) {
      try {
        numero = await prochainNumeroDevis();
      } catch (err) {
        alert("Impossible de numéroter le devis : " + (err as Error).message);
        return;
      }
    }

    // Ligne vierge jamais alimentée → écartée. Les lignes « À CHIFFRER » sont conservées
    // (le patron doit les compléter ensuite) mais n'entrent jamais dans les totaux.
    const lignesNettoyees = lignesAvecRemise.filter(
      (l) =>
        l.a_chiffrer ||
        l.designation.trim() ||
        (typeof l.qte === "number" && l.qte > 0) ||
        (typeof l.pu_ht === "number" && l.pu_ht !== 0)
    );

    const ponctuelle = parseFloat(surfacePonctuelle.replace(",", "."));
    const payload = {
      ...(numero ? { numero } : {}),
      client_id: clientId,
      chantier_id: chantierId || null,
      objet: objet || null,
      adresse_chantier: adresseChantier || null,
      type_travaux: typeTravaux || null,
      validite_jours: validite,
      delai_jours: delai,
      acompte_pct: acompte,
      retenue_garantie_pct: retenueGarantie,
      tva_pct: autoliquidationTva ? 0 : tva,
      autoliquidation_tva: autoliquidationTva,
      siren_client: sirenClient.trim() || null,
      surface_m2: Number.isFinite(ponctuelle) && ponctuelle > 0 ? ponctuelle : null,
      lignes: lignesNettoyees,
    };

    const res = await fetch(
      devisEnEditionId ? `/api/devis/${devisEnEditionId}` : "/api/devis",
      {
        method: devisEnEditionId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => null);

    if (!res.ok || data?.error) {
      alert(
        "Erreur : " +
          (data?.error ||
            (devisEnEditionId
              ? "Erreur serveur lors de la mise à jour du devis."
              : "Erreur serveur lors de la création du devis."))
      );
      return;
    }

    setModalOuvert(false);
    reinitialiserFormulaireDevis();
    fetchTout();
  }

  async function changerStatut(d: Devis, statut: string) {
    const { error } = await supabase.from("devis").update({ statut }).eq("id", d.id);
    if (error) return;

    const accepte = statut === "accepte" || statut === "signe";
    if (accepte && d.statut !== "accepte" && d.statut !== "signe") {
      await genererFactureAcompte(d);
    }
    fetchTout();
  }


  async function ouvrirModaleFacturation(d: Devis) {
    setDevisToBill(d);
    setCapaciteFacturation(null);
    const { data: facturesLiees } = await supabase
      .from("factures")
      .select("id, numero, type_facture, statut, tva_pct, autoliquidation_tva, facture_origine_id, lignes")
      .eq("devis_id", d.id);

    const cap = calculerCapaciteFacturationDevis({
      devisStatut: d.statut,
      lignesDevis: d.lignes,
      tvaDefautDevis: d.tva_pct,
      autoliquidationTva: Boolean(d.autoliquidation_tva),
      facturesLiees: facturesLiees ?? [],
    });
    setCapaciteFacturation(cap);
    if (cap.pctDejaFacture > 0) {
      setBillType("situation");
      setBillPct(Math.min(100, Math.round(cap.pctDejaFacture + 20)));
    } else {
      setBillType("acompte");
      setBillPct(d.acompte_pct ?? 30);
    }
  }

  async function handleGenererFacture(e: React.FormEvent) {
    e.preventDefault();
    if (!devisToBill) return;
    const d = devisToBill;
    
    // Numérotation : les trois cas passent désormais par une RPC verrouillée et
    // scopée entreprise (migration 20261001). Avant, l'acompte et le solde
    // Passaient par un max+1 calculé en JS, sans contrainte UNIQUE en base.
    //   situation  → generer_prochain_numero_sit (SIT-YYYY-###)
    //   acompte    → generer_prochain_numero_fac (FAC-YYYY-###)
    //   solde       → idem
    let numero: string;
    try {
      if (billType === "situation") {
        const { data, error } = await supabase.rpc("generer_prochain_numero_sit");
        if (error) throw error;
        if (!data) throw new Error("la RPC n'a renvoyé aucun numéro");
        numero = data;
      } else {
        numero = await prochainNumeroFacture();
      }
    } catch (err) {
      alert("Impossible de numéroter la facture : " + (err as Error).message);
      return;
    }
    let lignesFacture: Ligne[] = [];
    
    if (billType === "totale") {
      // On copie les lignes chiffrées uniquement (jamais les « À CHIFFRER »).
      lignesFacture = d.lignes.filter((l) => !l.a_chiffrer);

      // Récupérer les factures d'acompte ET de situation non annulées pour déduction complète (ventilation par TVA)
      const { data: facturesAnterieures } = await supabase
        .from("factures")
        .select("numero, type_facture, statut, tva_pct, lignes")
        .eq("devis_id", d.id)
        .in("type_facture", ["acompte", "situation"])
        .neq("statut", "annulee");

      if (facturesAnterieures && facturesAnterieures.length > 0) {
        const deductions = construireLignesDeductionFacturesAnterieures(
          facturesAnterieures,
          d.tva_pct,
        );
        lignesFacture.push(...(deductions as Ligne[]));
      }
    } else if (billType === "acompte") {
      // Ligne(s) d'acompte avec reprise proportionnelle de la remise commerciale éventuelle
      lignesFacture = construireLignesAcompteDevis({
        numeroDevis: d.numero,
        objetDevis: d.objet,
        pct: billPct,
        lignesDevis: d.lignes,
        tvaDefautDevis: d.tva_pct,
        autoliquidationTva: Boolean(d.autoliquidation_tva),
      }).map((la) => ({
        designation: la.designation,
        description: la.description ?? undefined,
        qte: la.qte,
        unite: la.unite,
        pu_ht: la.pu_ht,
        catalogue_id: null,
        pu_revient: null,
        type_cout: null,
        tva_pct: la.tva_pct ?? null,
        a_chiffrer: false,
        type_ligne: la.type_ligne ?? null,
        remise_mode: la.remise_mode ?? null,
        remise_valeur: la.remise_valeur ?? null,
      }));
    } else if (billType === "situation") {
      // Situation différentielle (N vs N-1) : avancement cumulé - déduction acomptes/situations antérieurs
      const { data: facturesAnterieures } = await supabase
        .from("factures")
        .select("numero, type_facture, statut, tva_pct, lignes")
        .eq("devis_id", d.id)
        .in("type_facture", ["acompte", "situation"])
        .neq("statut", "annulee");

      const resSit = construireLignesSituationDifferentielle({
        pctCumule: billPct,
        pctDejaFacture: capaciteFacturation?.pctDejaFacture ?? 0,
        lignesDevis: d.lignes,
        facturesAnterieures: facturesAnterieures ?? [],
        tvaDefautDevis: d.tva_pct,
        autoliquidationTva: Boolean(d.autoliquidation_tva),
      });

      if (!resSit.ok) {
        alert(resSit.erreur);
        return;
      }

      lignesFacture = resSit.lignes.map((ls) => ({
        designation: ls.designation,
        description: ls.description ?? undefined,
        qte: ls.qte,
        unite: ls.unite,
        pu_ht: ls.pu_ht,
        catalogue_id: ls.catalogue_id ?? null,
        pu_revient: ls.pu_revient ?? null,
        type_cout: ls.type_cout ?? null,
        tva_pct: ls.tva_pct ?? null,
        a_chiffrer: false,
        type_ligne: ls.type_ligne ?? null,
      }));
    }

    // Appel de la route officielle POST /api/factures (Phase 4 + Moteur V2.1)
    // avec transmission contractuelle du taux de retenue du devis
    const res = await fetch("/api/factures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        numero,
        devis_id: d.id,
        client_id: d.client_id,
        chantier_id: d.chantier_id || null,
        objet: `${billType === "totale" ? "Facture" : billType === "acompte" ? "Acompte" : "Situation d'avancement"} — ${d.objet ?? d.numero}`,
        adresse_chantier: d.adresse_chantier,
        type_travaux: d.type_travaux,
        type_facture: billType === "totale" ? "solde" : billType,
        statut: "brouillon",
        tva_defaut_pct: d.tva_pct,
        autoliquidation_tva: Boolean(d.autoliquidation_tva),
        retenue_garantie_pct: d.retenue_garantie_pct ?? 0,
        lignes: lignesFacture,
      }),
    });
    const resData = await res.json().catch(() => null);

    if (!res.ok || resData?.error) {
      alert("Erreur lors de la génération de la facture : " + (resData?.error || "Erreur serveur."));
    } else {
      alert(`Facture ${numero} générée dans l'onglet Factures.`);
    }
    
    setDevisToBill(null);
    fetchTout();
  }

  async function genererFactureAcompte(d: Devis) {
    const { data: existantes } = await supabase
      .from("factures")
      .select("id")
      .eq("devis_id", d.id)
      .eq("type_facture", "acompte");

    if (existantes && existantes.length > 0) {
      afficherToast(`Acompte déjà généré pour le devis ${d.numero}`);
      return;
    }

    const totalHT = calculerDevis(d.lignes).total_ht;
    const pct = d.acompte_pct ?? 30;
    const montantHT = Math.round(totalHT * (pct / 100) * 100) / 100;
    const lignesAcompte = construireLignesAcompteDevis({
      numeroDevis: d.numero,
      objetDevis: d.objet,
      pct,
      lignesDevis: d.lignes,
      tvaDefautDevis: d.tva_pct,
      autoliquidationTva: Boolean(d.autoliquidation_tva),
    });

    let numero: string;
    try {
      numero = await prochainNumeroFacture();
    } catch (e) {
      // Voir handleGenererFacture : la RPC est la seule source du numéro, on ne
      // fabrique pas de repli qui pourrait entrer en collision.
      afficherToast("Impossible de numéroter la facture d'acompte : " + (e as Error).message);
      return;
    }

    const echeance = new Date();
    echeance.setDate(echeance.getDate() + 15);

    // Appel de la route officielle POST /api/factures (Phase 4 + Moteur V2.1)
    // avec transmission contractuelle du taux de retenue du devis
    const res = await fetch("/api/factures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        numero,
        devis_id: d.id,
        client_id: d.client_id,
        chantier_id: d.chantier_id || null,
        objet: `Acompte ${pct}% devis ${d.numero}`,
        adresse_chantier: d.adresse_chantier,
        type_travaux: d.type_travaux,
        type_facture: "acompte",
        statut: "en_attente",
        echeance: echeance.toISOString().slice(0, 10),
        tva_defaut_pct: d.tva_pct,
        autoliquidation_tva: Boolean(d.autoliquidation_tva),
        retenue_garantie_pct: d.retenue_garantie_pct ?? 0,
        lignes: lignesAcompte,
      }),
    });
    const resData = await res.json().catch(() => null);

    if (!res.ok || resData?.error) {
      afficherToast(`⚠️ Erreur génération acompte : ${resData?.error || "Erreur serveur"}`);
      return;
    }

    afficherToast(`✓ Facture d'acompte ${pct}% générée : ${fmtEuro(montantHT)}`);
    fetchTout();
  }

  function initierConversionChantier(d: Devis) {
    const texte = `${d.type_travaux || ""} ${d.objet || ""}`.toLowerCase();
    const metierDetecte: MetierBna = texte.includes("terrasse")
      ? "terrasse"
      : texte.includes("cloture") || texte.includes("clôture") || texte.includes("brise-vue")
      ? "cloture"
      : "bardage";
    setMetierConversion(metierDetecte);
    setDevisToConvert(d);
  }

  async function transformerEnChantier(d: Devis, metierForce?: MetierBna) {
    // Si appelé sans métier explicite, ouvrir la modale de qualification obligatoire
    if (!metierForce) {
      initierConversionChantier(d);
      return;
    }
    await executerConversionEnChantier(d, metierForce);
  }

  async function executerConversionEnChantier(d: Devis, metierChoisi: MetierBna) {
    setConversionEnCours(true);

    // O3-B8 : `chantiers` est la RACINE de la hiérarchie entreprise — NOT NULL
    // sans DEFAULT, et SANS trigger possible (`tg_set_entreprise_par_chantier()`
    // résout la valeur en lisant le PARENT, or la racine n'a pas de parent).
    // `entreprise_id` vient donc du claim, comme partout ailleurs dans ce
    // fichier (cf. `genererFacture`), et non d'une constante de tenant.
    const { entreprise_id } = await resoudreContexteEntreprise(null);

    // Fail-closed : sans contexte entreprise, AUCUNE écriture — et surtout
    // AUCUN `devis.statut = 'accepte'` ci-dessous, sinon un devis serait marqué
    // accepté alors qu'aucun chantier n'a été créé.
    if (!estUuid(entreprise_id)) {
      console.error(
        "Devis → chantier : conversion refusée — contexte entreprise introuvable ou invalide dans la session."
      );
      alert(
        "Impossible de transformer le devis en chantier : votre session ne contient pas d'entreprise identifiée. Le devis reste inchangé."
      );
      setConversionEnCours(false);
      setDevisToConvert(null);
      return;
    }

    const isTerrasse = metierChoisi === "terrasse";
    const isCloture = metierChoisi === "cloture";
    const checklist = isTerrasse
      ? {
          metier: "terrasse",
          phases_dtu: {
            support: { statut: "a_faire", notes: "Préparation terrain" },
            implantation: { statut: "a_faire", notes: "Piquetage / équerrage" },
            plots: { statut: "a_faire", notes: "Disposition plots" },
            lambourdes: { statut: "a_faire", notes: "Solivage et bandes" },
            platelage: { statut: "a_faire", notes: "Fixation lames" },
            finitions: { statut: "a_faire", notes: "Rives et réceptions" },
          },
        }
      : isCloture
      ? {
          metier: "cloture",
          implantation: false,
          poteaux_scelles: false,
          lames_posees: false,
          finitions: false,
        }
      : { tasseaux: false, pare_pluie: false, pose: false, finition: false };

    const nouveauChantierId = crypto.randomUUID();

    const { error: chantierError } = await supabase.from("chantiers").insert({
      id: nouveauChantierId,
      nom: d.objet || d.type_travaux || d.numero,
      client_id: d.client_id,
      adresse_chantier: d.adresse_chantier,
      statut: "prevu",
      materiau_structurel: isTerrasse ? "pin_cl4" : MATERIAU_STRUCTUREL_DEFAUT,
      moyen_acces: isTerrasse || isCloture ? "plain_pied" : MOYEN_ACCES_DEFAUT,
      zone_vent: ZONE_VENT_DEFAUT,
      prix_vente_ht: d.total_ht ?? null,
      surface_m2: d.surface_m2 ?? null,
      code_acces:
        (isTerrasse ? "BNA-T" : isCloture ? "BNA-C" : "BNA-") +
        Math.random().toString(36).substring(2, 8).toUpperCase(),
      metier: metierChoisi,
      checklist,
      entreprise_id,
    } as any);

    if (chantierError) {
      alert("Erreur création chantier : " + chantierError.message);
      setConversionEnCours(false);
      setDevisToConvert(null);
      return;
    }

    if (isTerrasse) {
      await (supabase.from("chantier_terrasses") as any).insert({
        chantier_id: nouveauChantierId,
        entreprise_id,
        nom: "Terrasse principale",
        type_sol: "dalle_beton",
        essence_bois: "pin_cl4",
        systeme_terrasse: "bois_vis",
        longueur_m: 6.0,
        largeur_m: 4.0,
        hauteur_sol_cm: 15.0,
        pente_pct: 1.5,
      });
    } else if (isCloture) {
      await (supabase.from("chantier_clotures") as any).insert({
        chantier_id: nouveauChantierId,
        entreprise_id,
        nom: "Clôture principale",
      });
    }

    await supabase.from("devis").update({ statut: "accepte", chantier_id: nouveauChantierId }).eq("id", d.id);
    setConversionEnCours(false);
    setDevisToConvert(null);
    fetchTout();
    alert(`Chantier ${isTerrasse ? "Terrasse" : "Bardage"} créé à partir du devis.`);
  }

  async function supprimerDevis(d: Devis) {
    if (!confirm(`Supprimer le devis ${d.numero} ?`)) return;
    // Fix #8 : vérification des factures liées avant suppression.
    const { data: facturesLiees } = await supabase
      .from("factures")
      .select("id, numero")
      .eq("devis_id", d.id);
    if (facturesLiees && facturesLiees.length > 0) {
      const nums = facturesLiees.map((f: { numero: string }) => f.numero).join(", ");
      alert(`Impossible de supprimer le devis ${d.numero} : ${facturesLiees.length} facture(s) liée(s) existent (${nums}). Supprimez-les d'abord dans l'onglet Factures.`);
      return;
    }
    // Un devis signé est une PREUVE : `devis_signatures.devis_id` est en
    // ON DELETE RESTRICT (migration 20261003_devis_signature_provenance.sql,
    // §2). Sans ce contrôle préalable, la suppression échouerait sur une clé
    // étrangère et l'utilisateur recevrait un message technique illisible au
    // lieu d'une explication. La vérification est faite ici, avant le DELETE.
    const s = await signatureBloquante(d.id);
    if (s) {
      const quand = s.signed_at ? new Date(s.signed_at).toLocaleString("fr-FR") : "date inconnue";
      alert(
        `Impossible de supprimer le devis ${d.numero} : il porte une preuve de signature.` +
          `\nSignataire : ${s.signataire_nom || "non renseigné"} — ${quand}.` +
          `\nUn devis signé est un document contractuel : il ne peut pas être effacé.`
      );
      return;
    }
    const { error } = await supabase.from("devis").delete().eq("id", d.id);
    if (error) {
      alert("Erreur lors de la suppression : " + error.message);
      return;
    }
    fetchTout();
  }

  // Dette résorbée : `devis_signatures` est créée par la migration 20261003 et
  // présente dans types/supabase.ts (régénéré depuis la base validée 58/58).
  async function signatureBloquante(devisId: string) {
    const { data } = await supabase.from("devis_signatures").select("id, signed_at, signataire_nom").eq("devis_id", devisId).limit(1);
    const lignes = data ?? [];
    return lignes[0] ?? null;
  }

  function imprimer() {
    window.print();
  }

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed top-16 left-1/2 z-[300] max-w-[90vw] -translate-x-1/2 rounded-xl border border-emerald-500/40 bg-[#18181b] px-4 py-3 text-sm font-bold text-emerald-400 shadow-xl shadow-black/40">
          {toast}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">Devis Commerciaux</h1>
          <p className="text-xs text-gray-400">Édition des devis, acomptes automatiques et transformation en chantiers</p>
        </div>
        <button
          onClick={() => setModalOuvert(true)}
          className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-red-600/10 transition-all hover:bg-red-700"
        >
          <span>+</span> Nouveau Devis
        </button>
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
          Chargement des devis…
        </div>
      ) : devis.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#27272a] bg-[#18181b]/30 p-12 text-center space-y-3">
          <p className="text-sm font-medium text-gray-400">Aucun devis pour l&apos;instant.</p>
          <button
            onClick={() => setModalOuvert(true)}
            className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
          >
            + Créer un premier devis
          </button>
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2">
          {devis
            .filter((d) => {
              if (metierFilter === "tous") return true;
              const code = normaliserMetierCode(`${d.type_travaux ?? ""} ${d.objet ?? ""}`);
              return code === metierFilter;
            })
            .map((d) => {
            const totalHT = d.total_ht && d.total_ht > 0 ? d.total_ht : calculerDevis(d.lignes || []).total_ht;
            const totalTTC = totalHT * (1 + (d.tva_pct || 10) / 100);
            const nomClient = d.clients?.societe || d.clients?.nom || "Client direct";
            const nbACHiffrer = (d.lignes || []).filter((l) => l.a_chiffrer).length;
            const margeConnue =
              (d.cout_matiere_ht ?? 0) + (d.cout_main_oeuvre_ht ?? 0) > 0 ||
              (d.marge_ht ?? 0) !== 0;
            const metierCode = normaliserMetierCode(`${d.type_travaux ?? ""} ${d.objet ?? ""}`);
            const metierCfg = METIER_BADGE_CONFIG[metierCode];

            return (
              <Surface
                key={d.id}
                className="flex flex-col justify-between p-4.5 shadow-md transition-all hover:border-red-600/60 hover:bg-[#18181b]"
                radius="2xl"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-gray-300">{d.numero}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${metierCfg.badgeClass}`}>
                          {metierCfg.label}
                        </span>
                        <span className="text-xs text-gray-500">· {new Date(d.date_emission).toLocaleDateString("fr-FR")}</span>
                        {Number(d.retenue_garantie_pct ?? 0) > 0 && (
                          <span className="rounded-md bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 text-3xs font-semibold text-amber-300">
                            RG {Number(d.retenue_garantie_pct)}%
                          </span>
                        )}
                      </div>
                      <h2 className="text-base font-bold text-white mt-0.5">{nomClient}</h2>
                      {d.objet && <p className="text-xs text-gray-400 line-clamp-1">{d.objet}</p>}
                    </div>

                    <select
                      value={d.statut}
                      onChange={(e) => changerStatut(d, e.target.value)}
                      className={`rounded-xl border px-2.5 py-1 text-xs font-bold uppercase tracking-wider focus:outline-none ${
                        d.statut === "accepte"
                          ? "border-[#27272a] bg-white/5 text-gray-400"
                          : d.statut === "refuse"
                          ? "border-red-500/40 bg-red-950/40 text-red-300"
                          : d.statut === "envoye"
                          ? "border-red-600/40 bg-sky-950/40 text-gray-400"
                          : "border-slate-600 bg-transparent text-gray-300"
                      }`}
                      aria-label="Statut du devis"
                    >
                      <option value="brouillon" className="bg-transparent text-white">Brouillon</option>
                      <option value="envoye" className="bg-transparent text-white">Envoyé</option>
                      <option value="accepte" className="bg-transparent text-white">Accepté</option>
                      <option value="refuse" className="bg-transparent text-white">Refusé</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-transparent p-2.5 border border-[#27272a]">
                    <div>
                      <p className="text-2xs uppercase tracking-wide text-gray-500">Montant HT</p>
                      <p className="text-xs font-semibold text-gray-300">{fmtEuro(totalHT)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-2xs uppercase tracking-wide text-gray-500">Total TTC ({d.tva_pct}%)</p>
                      <p className="text-sm font-bold text-gray-300 font-mono">{fmtEuro(totalTTC)}</p>
                    </div>
                  </div>
                  
                  {(nbACHiffrer > 0 || margeConnue) && (
                    <div className="flex items-center justify-between gap-2 text-2xs">
                      {margeConnue && (
                        <span className="font-semibold text-emerald-400/90">
                          Marge : {Math.round((d.marge_pct ?? 0) * 100) / 100}% · {fmtEuro(d.marge_ht)}
                        </span>
                      )}
                      {nbACHiffrer > 0 && (
                        <span className="font-bold text-amber-400">À CHIFFRER ×{nbACHiffrer}</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="mt-3.5 flex items-center justify-between border-t border-[#27272a] pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setApercu(d)}
                      className="rounded-xl border border-slate-600 bg-transparent px-3 py-1.5 text-xs font-semibold text-gray-300 hover:bg-[#18181b] flex items-center gap-1"
                    >
                      👁️ Aperçu PDF
                    </button>
                    {d.statut === "brouillon" && (
                      <button
                        onClick={() => chargerFormulaireDepuisDevis(d, d.id)}
                        className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
                        title="Modifier ce devis brouillon"
                      >
                        ✏️ Modifier
                      </button>
                    )}
                    <button
                      onClick={() => chargerFormulaireDepuisDevis(d, null)}
                      className="rounded-xl border border-[#3f3f46] bg-[#27272a] px-2.5 py-1.5 text-xs font-semibold text-gray-300 hover:bg-[#3f3f46]/50"
                      title="Dupliquer ce devis"
                    >
                      📋 Dupliquer
                    </button>
                    {/* Fix #3 : bouton Facturer → ouvre la modale de génération manuelle */}
                    {(d.statut === "accepte" || d.statut === "signe") && (
                      <button
                        onClick={() => ouvrirModaleFacturation(d)}
                        className="rounded-xl border border-emerald-600/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20"
                        title="Générer une facture (acompte / situation / totale)"
                      >
                        🧾 Facturer
                      </button>
                    )}
                    {d.statut !== "accepte" && d.statut !== "signe" && (
                      <button
                        onClick={() => transformerEnChantier(d)}
                        className="rounded-xl border border-[#27272a] bg-white/5 px-3 py-1.5 text-xs font-semibold text-gray-400 hover:bg-[#18181b]/40"
                        title="Valider et transformer en chantier"
                      >
                        ⚡ En chantier
                      </button>
                    )}
                  </div>

                  <button
                    onClick={() => supprimerDevis(d)}
                    className="text-xs text-gray-500 hover:text-red-400 p-1.5 transition-colors"
                    aria-label="Supprimer le devis"
                    title="Supprimer le devis"
                  >
                    🗑️
                  </button>
                </div>
              </Surface>
            );
          })}
        </div>
      )}

      {/* Fix #3 : Modale de génération de facture manuelle */}
      {devisToBill && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setDevisToBill(null)}
        >
          <form
            onSubmit={handleGenererFacture}
            onClick={(e) => e.stopPropagation()}
            className="bg-[#18181b] w-full max-w-md rounded-2xl border border-[#27272a] shadow-2xl p-6 space-y-5 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-white">Générer une facture</h2>
                <p className="text-xs text-gray-400 mt-0.5">Devis {devisToBill.numero} · {devisToBill.clients?.societe || devisToBill.clients?.nom || "—"}</p>
              </div>
              <button type="button" onClick={() => setDevisToBill(null)} className="text-gray-400 hover:text-white p-1.5" aria-label="Fermer">✕</button>
            </div>

            {/* Type de facture */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Type de facture</p>
              <div className="grid grid-cols-3 gap-2">
                {(["acompte", "situation", "totale"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setBillType(type)}
                    className={`rounded-xl border py-2 text-xs font-bold transition-all ${
                      billType === type
                        ? "border-emerald-500 bg-emerald-500/20 text-emerald-400"
                        : "border-[#27272a] bg-white/5 text-gray-400 hover:border-gray-500"
                    }`}
                  >
                    {type === "acompte" ? "Acompte" : type === "situation" ? "Situation" : "Totale"}
                  </button>
                ))}
              </div>
            </div>

            {/* Pourcentage (si acompte ou situation) */}
            {(billType === "acompte" || billType === "situation") && (
              <div className="space-y-1.5">
                <label htmlFor="chp-bill-pct" className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                  {billType === "acompte" ? "% d'acompte" : "% d'avancement cumulé"}
                </label>
                <div className="flex items-center gap-3">
                  <input id="chp-bill-pct"
                    type="range"
                    min={5}
                    max={100}
                    step={5}
                    value={billPct}
                    onChange={(e) => setBillPct(parseInt(e.target.value))}
                    className="flex-1 accent-emerald-500"
                  />
                  <span className="w-12 text-right text-sm font-bold text-white">{billPct}%</span>
                </div>
              </div>
            )}

            {/* Aperçu montant + capacité restante (anti-sur-facturation) */}
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 space-y-1">
              <div className="flex items-center justify-between text-xs text-gray-400">
                <span>Total devis HT</span>
                <span className="font-mono text-gray-200">{fmtEuro(devisToBill.total_ht && devisToBill.total_ht > 0 ? devisToBill.total_ht : calculerDevis(devisToBill.lignes || []).total_ht)}</span>
              </div>
              {capaciteFacturation && (
                <>
                  <div className="flex items-center justify-between text-xs text-gray-400">
                    <span>Déjà facturé ({capaciteFacturation.pctDejaFacture} %)</span>
                    <span className="font-mono text-amber-300">{fmtEuro(capaciteFacturation.totalFactureHt)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-gray-400">
                    <span>Reste facturable ({capaciteFacturation.resteFacturablePct} %)</span>
                    <span className="font-mono text-emerald-300 font-semibold">{fmtEuro(capaciteFacturation.resteFacturableHt)}</span>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-gray-300">
                  {billType === "totale"
                    ? "Solde facturé HT"
                    : billType === "situation"
                      ? "Montant net situation HT"
                      : "Montant acompte HT"}
                </span>
                <span className="font-mono text-sm font-black text-emerald-400">
                  {(() => {
                    const base = devisToBill.total_ht && devisToBill.total_ht > 0 ? devisToBill.total_ht : calculerDevis(devisToBill.lignes || []).total_ht;
                    const dejaFacture = capaciteFacturation?.totalFactureHt ?? 0;
                    const montant =
                      billType === "totale"
                        ? Math.max(0, base - dejaFacture)
                        : billType === "situation"
                          ? Math.max(0, Math.round((base * (billPct / 100) - dejaFacture) * 100) / 100)
                          : Math.round(base * (billPct / 100) * 100) / 100;
                    return fmtEuro(montant);
                  })()}
                </span>
              </div>
              {capaciteFacturation && !capaciteFacturation.autorise && (
                <p className="pt-1 text-xs font-semibold text-red-400">
                  {capaciteFacturation.raisonRefus}
                </p>
              )}
              <p className="text-2xs text-gray-500">TVA {devisToBill.tva_pct}% appliquée</p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDevisToBill(null)}
                className="flex-none rounded-xl border border-slate-600 bg-transparent px-4 py-2.5 text-xs font-semibold text-gray-300 hover:bg-white/5"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex-1 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 shadow-md transition-colors"
              >
                Générer la facture
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modale obligatoire de conversion Devis -> Chantier (Bardage ou Terrasse) */}
      {devisToConvert && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => { if (!conversionEnCours) setDevisToConvert(null); }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#18181b] w-full max-w-md rounded-2xl border border-[#27272a] shadow-2xl p-6 space-y-5 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-white">Transformer en chantier</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Devis {devisToConvert.numero} · {devisToConvert.clients?.societe || devisToConvert.clients?.nom || "—"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDevisToConvert(null)}
                disabled={conversionEnCours}
                className="text-gray-400 hover:text-white p-1.5"
                aria-label="Fermer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                Sélection obligatoire du corps d&apos;état
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  data-testid="option-conversion-bardage"
                  onClick={() => setMetierConversion("bardage")}
                  className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                    metierConversion === "bardage"
                      ? "border-[#D96B27] bg-[#D96B27]/20 text-white shadow-sm"
                      : "border-[#27272a] bg-white/5 text-gray-400 hover:border-gray-500"
                  }`}
                >
                  <p className="text-sm font-bold flex items-center gap-2">
                    <span>🏢</span>
                    <span>Bardage</span>
                  </p>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Façades, ITE, ossature bois/métal, fiches de débit
                  </p>
                </button>

                <button
                  type="button"
                  data-testid="option-conversion-terrasse"
                  onClick={() => setMetierConversion("terrasse")}
                  className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                    metierConversion === "terrasse"
                      ? "border-[#D96B27] bg-[#D96B27]/20 text-white shadow-sm"
                      : "border-[#27272a] bg-white/5 text-gray-400 hover:border-gray-500"
                  }`}
                >
                  <p className="text-sm font-bold flex items-center gap-2">
                    <span>🪵</span>
                    <span>Terrasse</span>
                  </p>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Platelage, lambourdage, plots DTU 51.4
                  </p>
                </button>

                <button
                  type="button"
                  data-testid="option-conversion-cloture"
                  onClick={() => setMetierConversion("cloture")}
                  className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                    metierConversion === "cloture"
                      ? "border-[#D96B27] bg-[#D96B27]/20 text-white shadow-sm"
                      : "border-[#27272a] bg-white/5 text-gray-400 hover:border-gray-500"
                  }`}
                >
                  <p className="text-sm font-bold flex items-center gap-2">
                    <span>🧱</span>
                    <span>Clôture</span>
                  </p>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Lames, poteaux, soubassement &amp; portillon
                  </p>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#27272a]">
              <button
                type="button"
                onClick={() => setDevisToConvert(null)}
                disabled={conversionEnCours}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-gray-400 hover:text-white"
              >
                Annuler
              </button>
              <button
                type="button"
                data-testid="confirmer-conversion-chantier"
                disabled={conversionEnCours}
                onClick={() => executerConversionEnChantier(devisToConvert, metierConversion)}
                className="rounded-xl bg-[#D96B27] hover:bg-[#E07A38] px-4 py-2 text-xs font-bold text-white shadow-sm transition-all flex items-center gap-2 cursor-pointer"
              >
                {conversionEnCours && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Confirmer et créer le chantier</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FAB (+) */}
      <FloatingActionButton
        onClick={ouvrirCreationDevis}
        aria-label="Créer un devis"
      >
        <span className="text-2xl font-bold leading-none">+</span>
      </FloatingActionButton>

      {modalOuvert &&
        createPortal(
          <div
            className="fixed inset-0 z-[10000] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => setModalOuvert(false)}
          >
            <form
              onSubmit={creerDevis}
              onClick={(e) => e.stopPropagation()}
              className="bg-[#18181b] w-full max-w-2xl h-[90dvh] sm:h-auto sm:max-h-[85vh] flex flex-col overflow-hidden rounded-xl border border-[#27272a] shadow-2xl animate-in fade-in"
            >
            <div className="flex items-center justify-between border-b border-[#27272a] px-4 min-h-[52px] py-2 sm:min-h-0 sm:py-3.5 shrink-0">
              <h2 className="text-[17px] sm:text-lg font-bold text-white">
                {devisEnEditionId ? "Modifier le devis" : "Nouveau Devis"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOuvert(false)}
                className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-lg text-lg sm:text-xl text-gray-400 hover:bg-white/5 hover:text-white"
                aria-label="Fermer"
              >
                ✕
              </button>
            </div>

            <div className="p-3 pb-6 overflow-y-auto flex-1 flex flex-col gap-2.5 sm:gap-4 sm:p-4">
              <select
                value={clientId}
                onChange={async (e) => {
                  const id = e.target.value;
                  setClientId(id);
                  setChantierId("");
                  setChantiersClient([]);
                  if (id) {
                    const { data } = await supabase
                      .from("chantiers")
                      .select("id, nom, code_acces, adresse_chantier, surface_m2")
                      .eq("client_id", id)
                      .order("created_at", { ascending: false });
                    if (data) setChantiersClient(data);
                  }
                }}
                required
                className="w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3.5 py-2 text-sm text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none sm:py-2.5 sm:text-sm sm:min-h-0"
                aria-label="Client"
              >
                <option value="">-- Choisir un client --</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.societe ? `${c.societe} (${c.nom})` : c.nom}
                  </option>
                ))}
              </select>

              {chantiersClient.length > 0 && (
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={chantierId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setChantierId(id);
                      // Auto-remplir l'adresse si elle est vide
                      const ch = chantiersClient.find(c => c.id === id);
                      if (ch && !adresseChantier) setAdresseChantier(ch.adresse_chantier || "");
                    }}
                    className="flex-1 w-full min-h-[42px] rounded-xl border border-red-700 bg-transparent px-3.5 py-2 text-sm text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none sm:py-2.5 sm:text-sm sm:min-h-0"
                    aria-label="Chantier"
                  >
                    <option value="">-- Lier à un chantier (optionnel) --</option>
                    {chantiersClient.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nom} {c.code_acces ? `· Code: ${c.code_acces}` : ""}
                      </option>
                    ))}
                  </select>
                  {chantierId && (
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => importerChiffrageTerrasse(chantierId)}
                        className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors"
                      >
                        Importer Terrasse
                      </button>
                      <button
                        type="button"
                        onClick={() => importerChiffrageCloture(chantierId)}
                        className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                      >
                        Importer Clôture
                      </button>
                      <button
                        type="button"
                        onClick={() => importerChiffrageBardage(chantierId)}
                        className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-2.5 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 transition-colors"
                      >
                        Importer Bardage
                      </button>
                    </div>
                  )}
                </div>
              )}

              {(chantierId || chantiersClient.length > 0) && (
                (() => {
                  const terrain = chantiersClient.find((c) => c.id === chantierId);
                  const surfChantier =
                    terrain && typeof terrain.surface_m2 === "number" && terrain.surface_m2 > 0
                      ? terrain.surface_m2
                      : null;
                  return (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5">
                      <div className="flex-1 w-full min-w-[160px]">
                        <label htmlFor="chp-surface-metre-m" className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                          Surface métré (m²)
                        </label>
                        <input id="chp-surface-metre-m"
                          type="number"
                          value={surfacePonctuelle}
                          onChange={(e) => setSurfacePonctuelle(e.target.value)}
                          placeholder={surfChantier ? `automatique : ${surfChantier} m²` : "surface ponctuelle…"}
                          className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-sm text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none sm:py-2 sm:text-sm sm:min-h-0"
                        />
                      </div>
                      <p className="text-xs text-gray-400 sm:max-w-[240px]">
                        {surfChantier
                          ? `Chantier métré : ${surfChantier} m² — utilisé automatiquement si vide.`
                          : "Si vide : le chantier lié fait foi ; sinon les lignes « m² » restent non chiffrées."}
                      </p>
                    </div>
                  );
                })()
              )}

              <input
                value={objet}
                onChange={(e) => setObjet(e.target.value)}
                placeholder="Objet (ex. Bardage bois claire-voie)"
                className="w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3.5 py-2 text-sm text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none sm:py-2.5 sm:text-sm sm:min-h-0"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  value={adresseChantier}
                  onChange={(e) => setAdresseChantier(e.target.value)}
                  placeholder="Adresse du chantier"
                  className="w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3.5 py-2 text-sm text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none sm:py-2.5 sm:text-sm sm:min-h-0"
                />
                <input
                  value={typeTravaux}
                  onChange={(e) => setTypeTravaux(e.target.value)}
                  placeholder="Type de travaux"
                  className="w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3.5 py-2 text-sm text-white placeholder:text-[#a1a1aa] focus:border-red-600 focus:outline-none sm:py-2.5 sm:text-sm sm:min-h-0"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
                <div>
                  <label htmlFor="chp-validite-j" className="text-3xs font-semibold uppercase text-gray-400 sm:text-xs">Validité (j)</label>
                  <input id="chp-validite-j"
                    type="number"
                    value={validite}
                    onChange={(e) => setValidite(parseInt(e.target.value) || 0)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-sm text-white focus:border-red-600 focus:outline-none sm:py-2 sm:text-sm sm:min-h-0"
                  />
                </div>
                <div>
                  <label htmlFor="chp-delai-j" className="text-3xs font-semibold uppercase text-gray-400 sm:text-xs">Délai (j)</label>
                  <input id="chp-delai-j"
                    type="number"
                    value={delai}
                    onChange={(e) => setDelai(parseInt(e.target.value) || 0)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-sm text-white focus:border-red-600 focus:outline-none sm:py-2 sm:text-sm sm:min-h-0"
                  />
                </div>
                <div>
                  <label htmlFor="chp-acompte" className="text-3xs font-semibold uppercase text-gray-400 sm:text-xs">Acompte (%)</label>
                  <input id="chp-acompte"
                    type="number"
                    value={acompte}
                    onChange={(e) => setAcompte(parseInt(e.target.value) || 0)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-sm text-white focus:border-red-600 focus:outline-none sm:py-2 sm:text-sm sm:min-h-0"
                  />
                </div>
                <div>
                  <label htmlFor="chp-retenue" className="text-3xs font-semibold uppercase text-amber-400 sm:text-xs">Retenue (Loi 1971)</label>
                  <select id="chp-retenue"
                    value={retenueGarantie}
                    onChange={(e) => setRetenueGarantie(parseFloat(e.target.value) || 0)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-amber-600/50 bg-amber-900/10 px-3 py-2 text-sm text-amber-100 focus:border-amber-400 focus:outline-none sm:py-2 sm:text-sm sm:min-h-0"
                  >
                    <option value="0" className="text-[#F5EFEA]">0% (Aucune)</option>
                    <option value="5" className="text-[#F5EFEA]">5% (Loi 71-584)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="chp-tva" className="text-3xs font-semibold uppercase text-gray-400 sm:text-xs">TVA (%)</label>
                  <input id="chp-tva"
                    type="number"
                    step="0.1"
                    disabled={autoliquidationTva}
                    value={autoliquidationTva ? 0 : tva}
                    onChange={(e) => setTva(parseFloat(e.target.value) || 0)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-600 bg-transparent px-3 py-2 text-sm text-white focus:border-red-600 focus:outline-none disabled:opacity-50 sm:py-2 sm:text-sm sm:min-h-0"
                  />
                </div>
                <div>
                  <label htmlFor="chp-maprimerenov" className="text-3xs font-semibold uppercase text-cyan-400 sm:text-xs">MaPrimeRénov'</label>
                  <select id="chp-maprimerenov"
                    value={profilRevenu}
                    onChange={(e) => setProfilRevenu(e.target.value as ProfilRevenu)}
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-cyan-600/50 bg-cyan-900/10 px-3 py-2 text-sm text-cyan-100 focus:border-cyan-400 focus:outline-none sm:py-2 sm:text-sm sm:min-h-0"
                  >
                    <option value="aucun" className="text-[#F5EFEA]">Aucun</option>
                    <option value="bleu" className="text-[#F5EFEA]">Bleu (Très modeste)</option>
                    <option value="jaune" className="text-[#F5EFEA]">Jaune (Modeste)</option>
                    <option value="violet" className="text-[#F5EFEA]">Violet (Interm.)</option>
                    <option value="rose" className="text-[#F5EFEA]">Rose (Aisé)</option>
                  </select>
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

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-400 sm:text-3xs">Lignes de prestation</p>
                {lignes.map((l, i) => (
                  <div key={i} className="grid grid-cols-3 gap-1.5 rounded-xl border border-[#27272a] bg-white/[0.04] p-2 sm:grid-cols-12 sm:items-center sm:gap-2 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0">
                    {l.a_chiffrer && (
                      <div className="col-span-3 flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 sm:col-span-12">
                        <span className="text-xs">⚠️</span>
                        <div className="min-w-0">
                          <p className="text-2xs font-bold uppercase tracking-wide text-amber-300 sm:text-3xs">À CHIFFRER</p>
                          <p className="text-2xs text-amber-200/80 sm:text-3xs">Cette prestation doit être complétée manuellement.</p>
                        </div>
                      </div>
                    )}
                    <div className="col-span-3 sm:col-span-4 space-y-1">
                      <label htmlFor={`chp-designation-${i}`} className="mb-1 block text-3xs font-semibold uppercase tracking-wider text-gray-500 sm:hidden">Désignation</label>
                      <input id={`chp-designation-${i}`}
                        value={l.designation}
                        onChange={(e) => updateLigne(i, { designation: e.target.value })}
                        placeholder="Désignation"
                        className="w-full min-h-[40px] rounded-xl border border-slate-600 bg-transparent px-2.5 py-2 text-sm text-white placeholder:text-[#a1a1aa] sm:min-h-0 sm:rounded-lg sm:py-2 sm:text-xs"
                      />
                      <input
                        value={l.description ?? ""}
                        onChange={(e) => updateLigne(i, { description: e.target.value })}
                        placeholder="Description / détail technique (optionnel)"
                        className="w-full rounded-lg border border-[#27272a] bg-[#27272a]/40 px-2 py-1 text-2xs text-gray-300 placeholder:text-gray-500 focus:border-[#3f3f46] focus:outline-none"
                      />
                      {l.justification && (
                        <p className="mt-1 text-2xs leading-tight text-emerald-300/80 sm:text-2xs" title={`Confiance : ${Math.round((l.confiance ?? 0) * 100)} %`}>
                          {l.justification}
                        </p>
                      )}
                    </div>
                    <div className="col-span-1 sm:col-span-2">
                      <label htmlFor={`chp-quantite-${i}`} className="mb-1 block text-3xs font-semibold uppercase tracking-wider text-gray-500 sm:hidden">Quantité</label>
                      <input id={`chp-quantite-${i}`}
                        type="number"
                        value={l.qte ?? ""}
                        onChange={(e) => updateLigne(i, { qte: parseFloat(e.target.value) || 0 })}
                        placeholder="Qté"
                        className="w-full min-h-[40px] rounded-xl border border-slate-600 bg-transparent px-2.5 py-2 text-sm text-white placeholder:text-[#a1a1aa] sm:min-h-0 sm:rounded-lg sm:py-2 sm:text-xs"
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-1">
                      <label htmlFor={`chp-unite-${i}`} className="mb-1 block text-3xs font-semibold uppercase tracking-wider text-gray-500 sm:hidden">Unité</label>
                      <input id={`chp-unite-${i}`}
                        value={l.unite}
                        onChange={(e) => updateLigne(i, { unite: e.target.value })}
                        placeholder="Unité"
                        className="w-full min-h-[40px] rounded-xl border border-slate-600 bg-transparent px-2 py-2 text-sm text-white placeholder:text-[#a1a1aa] sm:min-h-0 sm:rounded-lg sm:py-2 sm:text-xs"
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-2">
                      <label htmlFor={`chp-prix-u-ht-${i}`} className="mb-1 block text-3xs font-semibold uppercase tracking-wider text-gray-500 sm:hidden">Prix u. HT</label>
                      <input id={`chp-prix-u-ht-${i}`}
                        type="number"
                        value={l.pu_ht ?? ""}
                        onChange={(e) => updateLigne(i, { pu_ht: parseFloat(e.target.value) || 0 })}
                        placeholder="PU HT"
                        className="w-full min-h-[40px] rounded-xl border border-slate-600 bg-transparent px-2 py-2 text-sm text-white placeholder:text-[#a1a1aa] sm:min-h-0 sm:rounded-lg sm:py-2 sm:text-xs"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-2">
                      <label htmlFor={`chp-tva-ligne-${i}`} className="mb-1 block text-3xs font-semibold uppercase tracking-wider text-gray-500 sm:hidden">TVA %</label>
                      <select
                        id={`chp-tva-ligne-${i}`}
                        disabled={autoliquidationTva}
                        value={autoliquidationTva ? 0 : (l.tva_pct ?? tva)}
                        onChange={(e) => updateLigne(i, { tva_pct: parseFloat(e.target.value) })}
                        aria-label="Taux TVA ligne"
                        className="w-full min-h-[40px] rounded-xl border border-slate-600 bg-[#18181b] px-1.5 py-2 text-xs text-white disabled:opacity-50 sm:min-h-0 sm:rounded-lg sm:py-2"
                      >
                        <option value={0}>0 %</option>
                        <option value={5.5}>5,5 %</option>
                        <option value={10}>10 %</option>
                        <option value={20}>20 %</option>
                      </select>
                    </div>
                    <div className="col-span-1 flex items-end justify-end sm:col-span-1 sm:items-center sm:justify-center">
                      <button
                        type="button"
                        onClick={() => supprimerLigne(i)}
                        className="flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-gray-500 hover:bg-red-500/10 hover:text-red-400 sm:min-h-0 sm:p-1 sm:text-xs"
                      >
                        <span className="inline sm:hidden">🗑 Supprimer</span>
                        <span className="hidden text-lg leading-none sm:inline">✕</span>
                      </button>
                    </div>
                  </div>
                ))}
                <div className="flex flex-col sm:flex-row items-stretch gap-1.5 sm:gap-2 rounded-xl border border-violet-500/40 bg-violet-500/5 p-1.5 sm:p-2">
                  <div className="flex flex-1 items-center bg-transparent relative">
                    <input
                      value={promptIA}
                      onChange={(e) => setPromptIA(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          genererLigneIA();
                        }
                      }}
                      placeholder="✨ Décris la prestation ou dicte-la au micro..."
                      disabled={genererIAEnCours}
                      className="w-full min-h-[42px] sm:min-h-0 rounded-lg border border-violet-500/40 bg-transparent pl-3 pr-10 py-2 text-sm text-white placeholder:text-gray-500 disabled:opacity-50 sm:py-1.5 sm:text-xs"
                    />
                    <button
                      type="button"
                      disabled={ecouteEnCours}
                      onClick={() => {
                        if (ecouteEnCours) return;
                        if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
                          alert("Votre navigateur ne supporte pas la dictée vocale.");
                          return;
                        }
                        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
                        const recognition = new SpeechRec!();
                        recognition.lang = 'fr-FR';
                        setEcouteEnCours(true);
                        setPromptIA("Écoute en cours...");
                        recognition.onresult = (event: { results: Array<{ [key: number]: { transcript: string } }> }) => {
                          setPromptIA(event.results[0][0].transcript);
                        };
                        recognition.onerror = (event: { error: string }) => {
                          setPromptIA("");
                          if (event.error === 'aborted') return;
                          let msg = "Erreur micro (" + event.error + "). ";
                          if (event.error === 'not-allowed') {
                            msg += "Veuillez autoriser l'accès au micro dans les paramètres de votre navigateur.";
                          }
                          alert(msg);
                        };
                        recognition.onend = () => {
                          setEcouteEnCours(false);
                        };
                        try {
                          recognition.start();
                        } catch (err) {
                          setEcouteEnCours(false);
                          setPromptIA("");
                        }
                      }}
                      className="absolute right-2 text-violet-400 hover:text-violet-300 transition-colors p-2 sm:p-1 disabled:opacity-40 text-lg sm:text-base"
                      aria-label="Dicter avec le micro"
                      title={ecouteEnCours ? "Ecoute en cours..." : "Dicter avec le micro"}
                    >
                      🎙️
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={genererLigneIA}
                    disabled={genererIAEnCours || !promptIA.trim() || promptIA === "Écoute en cours..."}
                    className="w-full min-h-[44px] sm:w-auto sm:min-h-0 rounded-lg bg-violet-600 hover:bg-violet-500 px-4 py-2.5 text-sm sm:py-1.5 sm:text-xs font-bold text-white disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {genererIAEnCours ? "Génération..." : "✨ Générer avec l'IA"}
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={ajouterLigne}
                    className="w-full sm:w-auto min-h-[42px] sm:min-h-0 rounded-xl border-2 border-dashed border-slate-600 bg-transparent px-3 py-2 text-sm sm:py-1.5 sm:text-xs font-semibold text-gray-200 hover:bg-white/5 hover:border-[#3f3f46]"
                  >
                    + Ajouter une ligne vierge
                  </button>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      insererDepuisCatalogue(e.target.value);
                      e.target.value = "";
                    }}
                    className="w-full sm:flex-1 min-h-[42px] sm:min-h-0 rounded-xl border border-red-600/50 bg-transparent px-3 py-2 text-sm sm:py-1.5 sm:text-xs text-gray-400 font-medium hover:border-[#3f3f46]"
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

              <div className="rounded-xl border border-[#27272a] bg-[#27272a]/50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-amber-300">
                    Remise commerciale (optionnelle)
                  </span>
                  <div className="flex gap-1.5">
                    {(
                      [
                        { id: "aucune", label: "Aucune" },
                        { id: "pourcentage", label: "% HT" },
                        { id: "montant_ht", label: "Montant € HT" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRemiseMode(opt.id)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          remiseMode === opt.id
                            ? "border-amber-500/60 bg-amber-500/20 text-amber-300"
                            : "border-[#3f3f46] bg-[#18181b] text-gray-300 hover:bg-[#27272a]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {remiseMode !== "aucune" && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="text-3xs font-semibold uppercase text-[#a1a1aa]">
                        {remiseMode === "pourcentage" ? "Pourcentage (%)" : "Montant HT (€)"}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={remiseMode === "pourcentage" ? 100 : undefined}
                        value={remiseValeur}
                        onChange={(e) => setRemiseValeur(e.target.value)}
                        placeholder={remiseMode === "pourcentage" ? "Ex: 10" : "Ex: 250"}
                        className="mt-1 w-full rounded-lg border border-[#3f3f46] bg-[#18181b] px-2.5 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-3xs font-semibold uppercase text-[#a1a1aa]">
                        Libellé sur le devis / facture
                      </label>
                      <input
                        type="text"
                        value={remiseLibelle}
                        onChange={(e) => setRemiseLibelle(e.target.value)}
                        placeholder="Ex: Remise commerciale exceptionnelle"
                        className="mt-1 w-full rounded-lg border border-[#3f3f46] bg-[#18181b] px-2.5 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
                {remiseMode !== "aucune" && !resultatRemise.ok && (
                  <p className="text-xs text-red-400">{resultatRemise.erreur}</p>
                )}
              </div>

              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5 space-y-1.5 sm:px-4 sm:py-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs sm:text-3xs font-semibold uppercase tracking-wide text-gray-400">Coût matière</span>
                  <span className="text-sm sm:text-xs font-mono text-gray-200">{fmtEuro(apercuCalculs.cout_matiere_ht)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs sm:text-3xs font-semibold uppercase tracking-wide text-gray-400">Main d&apos;œuvre</span>
                  <span className="text-sm sm:text-xs font-mono text-gray-200">{fmtEuro(apercuCalculs.cout_main_oeuvre_ht)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs sm:text-3xs font-semibold uppercase tracking-wide text-gray-400">Marge estimée</span>
                  <span className="text-sm sm:text-xs font-mono text-emerald-400 font-bold">
                    {fmtEuro(apercuCalculs.marge_ht)} ({apercuCalculs.marge_pct.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-px bg-white/10/60" />
                {resumeRemiseApercu.aRemise ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase text-gray-400">Sous-total HT</span>
                      <span className="text-sm font-mono text-gray-200">{fmtEuro(resumeRemiseApercu.sousTotalHt)}</span>
                    </div>
                    <div className="flex items-center justify-between text-amber-300">
                      <span className="text-xs font-semibold uppercase">{resumeRemiseApercu.libelle}</span>
                      <span className="text-sm font-mono">- {fmtEuro(resumeRemiseApercu.totalRemiseHt)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold uppercase text-gray-100">Total HT remisé</span>
                      <span className="text-base font-bold font-mono text-white">{fmtEuro(totalHT)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between">
                    <span className="text-sm sm:text-sm font-bold uppercase text-gray-100">Total HT</span>
                    <span className="text-base font-bold font-mono text-white">{fmtEuro(totalHT)}</span>
                  </div>
                )}
                {calculsFiscauxApercu.tranches.map((tr) => (
                  <div key={tr.taux_tva} className="flex items-center justify-between text-gray-300">
                    <span className="text-xs">
                      {tr.taux_tva === 0 ? "TVA 0 % (Autoliquidation)" : `TVA ${tr.taux_tva} %`}
                      {calculsFiscauxApercu.tranches.length > 1 ? ` (sur ${fmtEuro(tr.base_ht)})` : ""}
                    </span>
                    <span className="text-xs font-mono">{fmtEuro(tr.montant_tva)}</span>
                  </div>
                ))}
                <div className="h-px bg-white/10/60" />
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold uppercase text-emerald-300">Total TTC</span>
                  <span className="text-lg sm:text-base font-black font-mono text-emerald-400">
                    {fmtEuro(calculsFiscauxApercu.total_ttc)}
                  </span>
                </div>
                {calculsFiscauxApercu.montant_retenue_ttc > 0 && (
                  <>
                    <div className="flex items-center justify-between text-amber-300">
                      <span className="text-xs">Retenue de garantie ({calculsFiscauxApercu.retenue_garantie_pct} %)</span>
                      <span className="text-xs font-mono">-{fmtEuro(calculsFiscauxApercu.montant_retenue_ttc)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold uppercase text-white">Net à payer TTC</span>
                      <span className="text-base font-black font-mono text-white">
                        {fmtEuro(calculsFiscauxApercu.net_a_payer_ttc)}
                      </span>
                    </div>
                  </>
                )}
                {profilRevenu !== 'aucun' && (
                  (() => {
                    const terrain = chantiersClient.find((c) => c.id === chantierId);
                    const surfaceCalc = parseFloat(surfacePonctuelle) || (terrain && terrain.surface_m2) || 0;
                    const aides = calculerAidesITE(surfaceCalc, profilRevenu, totalHT, extraireCodePostal(adresseChantier));
                    const reste = Math.max(0, calculsFiscauxApercu.total_ttc - aides.totalAides);
                    return (
                      <>
                        <div className="flex items-center justify-between text-cyan-300 mt-2">
                          <span className="text-xs sm:text-3xs font-semibold uppercase tracking-wide">Aides estimées (MPR + CEE)</span>
                          <span className="text-sm sm:text-xs font-mono">- {fmtEuro(aides.totalAides)}</span>
                        </div>
                        <div className="h-px bg-white/10/60 my-1" />
                        <div className="flex items-center justify-between">
                          <span className="text-sm sm:text-sm font-bold uppercase text-cyan-100">Reste à charge TTC</span>
                          <span className="text-xl sm:text-lg font-black font-mono text-cyan-400">{fmtEuro(reste)}</span>
                        </div>
                      </>
                    );
                  })()
                )}
              </div>
            </div>

            <div className="p-2.5 border-t border-[#27272a] flex flex-row sm:justify-end items-center gap-2 mt-auto shrink-0 bg-[#18181b] rounded-b-xl z-10 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={() => setModalOuvert(false)}
                className="flex-none min-h-[44px] sm:min-h-0 rounded-xl border border-slate-600 bg-[#18181b] px-3 sm:px-4 py-2 text-sm sm:py-2.5 sm:text-xs font-semibold text-gray-300 hover:bg-white/5"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex-1 min-w-[0] sm:flex-none min-h-[44px] sm:min-h-0 rounded-xl bg-red-600 px-3 sm:px-5 py-2 text-sm sm:py-2.5 sm:text-xs font-bold text-white hover:bg-red-700 shadow-md whitespace-nowrap"
              >
                {devisEnEditionId ? "Enregistrer les modifications" : "Enregistrer le Devis"}
              </button>
            </div>
          </form>
        </div>,
          document.body
        )}

      {apercu && entreprise && (
        <div
          className="fixed inset-0 z-[210] pt-48 overflow-y-auto bg-black/70 p-4"
          onClick={() => { setApercu(null); setSignatureData(null); setModeSignature(false); }}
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
                onClick={() => { setApercu(null); setSignatureData(null); setModeSignature(false); }}
                className="rounded-xl border border-slate-600 bg-[#18181b] px-4 py-2 text-xs font-semibold text-gray-300 hover:bg-[#18181b]"
              >
                Fermer
              </button>
            </div>
            <DocumentPDF
              doc={{
                kind: "devis",
                numero: apercu.numero,
                statut: apercu.statut,
                date_emission: apercu.date_emission,
                validite_jours: apercu.validite_jours,
                objet: apercu.objet,
                adresse_chantier: apercu.adresse_chantier,
                type_travaux: apercu.type_travaux,
                lignes: (apercu.lignes || [])
                  .filter((l) => !l.a_chiffrer)
                  .map((l) => ({
                    designation: l.designation || "—",
                    description: l.description,
                    qte: typeof l.qte === "number" && l.qte > 0 ? l.qte : 0,
                    unite: l.unite || "forfait",
                    pu_ht: typeof l.pu_ht === "number" && l.pu_ht > 0 ? l.pu_ht : 0,
                  })),
                tva_pct: apercu.tva_pct,
                autoliquidation_tva: apercu.autoliquidation_tva,
                siren_client: apercu.siren_client,
                acompte_pct: apercu.acompte_pct,
                delai_jours: apercu.delai_jours,
              }}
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
                <h3 className="text-sm font-bold text-gray-200">✍️ Signature du client</h3>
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
                      const ancienStatut = apercu.statut;
                      await supabase
                        .from("devis")
                        .update({ statut: "accepte" })
                        .eq("id", apercu.id);
                      // Fix #2 : cohérence avec changerStatut() — génère l'acompte si
                      // le devis n'était pas encore accepté/signé avant la signature.
                      if (ancienStatut !== "accepte" && ancienStatut !== "signe") {
                        await genererFactureAcompte({ ...apercu, statut: ancienStatut });
                      }
                      setApercu(null);
                      setModeSignature(false);
                      setSignatureData(null);
                      fetchTout();
                    }}
                    className="rounded-xl bg-red-600 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-red-600/10 hover:bg-red-600 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Valider la signature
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

export default function DevisPage() {
  // `useSearchParams` n'est utilisée QUE dans DevisContenu : cette page cliente
  // doit être enveloppée dans un <Suspense> (contrainte Next.js) pour ne pas
  // faire échouer le build (prerendering).
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-gray-400">Chargement…</div>}>
      <DevisContenu />
    </Suspense>
  );
}
