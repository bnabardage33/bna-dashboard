'use client';

import React, { useState, useRef, useEffect, useCallback, useMemo, use } from "react";
import {
  FileText, CheckCircle2, MessageSquare, Clock, Download,
  AlertCircle, Camera, HardHat, Send, X, Check, Bell, User, Wrench, Clipboard,
  Printer, CloudRain, PenLine
} from "lucide-react";
import Image from "next/image";
import DocumentPDF, { type Entreprise, type Client, type DocumentData } from "@/components/DocumentPDF";
import RapportClientPrint from "@/components/rapports/RapportClientPrint";
import SignatureModal, { type PreuveSignature } from "@/components/SignatureModal";
import {
  analyserSnapshot,
  preparerEtImprimer,
  STYLES_PRINT_RAPPORT,
  type RapportClientLeger,
  type SnapshotContenu,
} from "@/lib/rapports-client";

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface ChantierData {
  id: string;
  nom: string;
  adresse_chantier: string;
  date_fin_estimee?: string;
  created_at?: string;
  client_id?: string;
}

interface ClientData extends Client {}

interface AvancementDetails {
  nord?: Record<string, boolean>;
  sud?: Record<string, boolean>;
  est?: Record<string, boolean>;
  ouest?: Record<string, boolean>;
}

interface DevisLigne {
  qte: number;
  pu_ht: number;
}

// Résultat public pré-calculé côté serveur (aucun profil de revenu reçu).
interface SimulationAides {
  primeAnah: number;
  primeCEE: number;
  totalAides: number;
  resteACharge: number;
}

interface DevisRow extends DocumentData {
  id: string;
  retenue_garantie_pct?: number | null;
  simulation_aides?: SimulationAides | null;
}

interface FactureRow extends DocumentData {
  id: string;
}

type ActiveDoc = DocumentData & { id: string };

interface PhotoData {
  id: string;
  url_image: string;
  titre: string;
  date_ajout: string;
}

interface Intemperie {
  id: string;
  numero: string;
  motif: string;
  jour_arrete: boolean;
  cree_le: string;
  pluie_cumul?: number | null;
  rafales_max?: number | null;
  ampleur_impact?: string | null;
}

const TASKS_CATEGORIES = [
  { id: "nord", label: "Façade Nord", tasks: ["ossature", "isolation", "bardage", "finitions"] },
  { id: "sud", label: "Façade Sud", tasks: ["ossature", "isolation", "bardage", "finitions"] },
  { id: "est", label: "Façade Est", tasks: ["ossature", "isolation", "bardage", "finitions"] },
  { id: "ouest", label: "Façade Ouest", tasks: ["ossature", "isolation", "bardage", "finitions"] }
] as const;

export default function ClientPortalPrototype({ params }: { params: Promise<{ code_acces: string }> }) {
  const unwrappedParams = use(params);
  const codeAcces = unwrappedParams.code_acces;
  
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  
  const [chantierData, setChantierData] = useState<ChantierData | null>(null);
  const [clientData, setClientData] = useState<ClientData | null>(null);
  const [avancement, setAvancement] = useState<number>(0);
  const [avancementDetails, setAvancementDetails] = useState<AvancementDetails | null>(null);
  const [devisData, setDevisData] = useState<DevisRow[]>([]);
  const [facturesData, setFacturesData] = useState<FactureRow[]>([]);
  const [activeDoc, setActiveDoc] = useState<ActiveDoc | null>(null);
  const [entreprise, setEntreprise] = useState<Entreprise | null>(null);
  const [isPageLoading, setIsPageLoading] = useState(true);
  const [signingDevis, setSigningDevis] = useState<{ id: string; numero: string; retenueGarantiePct?: number | null } | null>(null);

  const [photos, setPhotos] = useState<PhotoData[]>([]);
  const [lightboxPhoto, setLightboxPhoto] = useState<PhotoData | null>(null);

  const [rapportsClient, setRapportsClient] = useState<RapportClientLeger[]>([]);
  const [intemperies, setIntemperies] = useState<Intemperie[]>([]);
  const [apercuRapport, setApercuRapport] = useState<{
    titre: string;
    snapshot: SnapshotContenu;
  } | null>(null);

  useEffect(() => {
    const fetchRealData = async () => {
      try {
        const res = await fetch(`/api/espace-client/${codeAcces}`, { cache: "no-store" });

        if (!res.ok) {
          setChatMessages([
            { role: 'assistant', content: "Bonjour ! Ce code d'accès semble invalide, mais vous pouvez tester le chatbot." }
          ]);
          return;
        }

        const data: {
          entreprise?: Entreprise;
          chantier?: ChantierData;
          client?: ClientData;
          avancement: number;
          avancementDetails?: AvancementDetails;
          devis?: DevisRow[];
          factures?: FactureRow[];
          rapports?: RapportClientLeger[];
          intemperies?: Intemperie[];
          photos?: PhotoData[];
        } = await res.json();

        if (data.entreprise) setEntreprise(data.entreprise);
        if (data.chantier) setChantierData(data.chantier);
        if (data.client) setClientData(data.client);
        setAvancement(data.avancement);
        if (data.avancementDetails) setAvancementDetails(data.avancementDetails);
        setDevisData(data.devis || []);
        setFacturesData(data.factures || []);
        setRapportsClient(data.rapports || []);
        setIntemperies(data.intemperies || []);
        setPhotos(data.photos || []);

        const clientName = data.client?.nom || "Client";
        const chantierNom = data.chantier?.nom || "d'Arcachon";
        setChatMessages([
          { role: 'assistant', content: `Bonjour, je suis l'assistant BNA, comment puis-je vous aider sur votre chantier ${chantierNom} ?` }
        ]);
        nouvelleSession();
      } catch {
        console.error("Failed to fetch real data");
      } finally {
        setIsPageLoading(false);
      }
    };

    if (codeAcces) {
      fetchRealData();
    }
  }, [codeAcces]);

  /**
   * Rechargement des documents après une signature réussie.
   *
   * DELIBEREMENT distinct de `fetchRealData` : celle-ci remet l'état de session
   * du chat à zéro (`nouvelleSession()`, message d'accueil), ce qui effacerait
   * la conversation du client au moment précis où il vient d'obtenir ce qu'il
   * demandait. Ici on ne recharge que les documents, pour que le devis passe
   * visuellement en « Validé et signé ».
   *
   * C'est une QUESTION D'AFFICHAGE, pas de sécurité. Le statut fait foi en base,
   * et la RPC le refuse une seconde fois si on rappelait le parcours : un
   * rechargement manquant ne fait pas réapparaître le bouton, il fait seulement
   * rester un devis signé sur un affichage périmé. Aucun état de signature
   * n'est déduit de cette réponse.
   */
  const rechargerDocuments = useCallback(async () => {
    try {
      const res = await fetch(`/api/espace-client/${codeAcces}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        devis?: DevisRow[];
        factures?: FactureRow[];
      };
      if (data.devis) setDevisData(data.devis);
      if (data.factures) setFacturesData(data.factures);
    } catch {
      console.error("Failed to reload documents after signature");
    }
  }, [codeAcces]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [chatMessages, isChatOpen]);

  const hasSummarized = useRef(false);
  const sessionIdRef = useRef<string | null>(null);
  const nouvelleSession = () => {
    sessionIdRef.current = crypto.randomUUID();
    hasSummarized.current = false;
  };

  const endConversationAndSummarize = async (finalMessages: ChatMessage[]) => {
    if (hasSummarized.current) return;
    hasSummarized.current = true;
    
    try {
      await fetch(`/api/espace-client/${codeAcces}/chat-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          messages: finalMessages,
          sessionId: sessionIdRef.current
        })
      });
    } catch {
      console.error("Failed to summarize");
    }
  };

  const closeChat = () => {
    setIsChatOpen(false);
    if (chatMessages.length > 1 && !hasSummarized.current) {
      endConversationAndSummarize(chatMessages);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim()) return;

    const userMsg: ChatMessage = { role: 'user', content: inputValue };
    const newMessages = [...chatMessages, userMsg];
    setChatMessages(newMessages);
    setInputValue("");
    setIsLoading(true);

    try {
      const res = await fetch(`/api/espace-client/${codeAcces}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          messages: newMessages,
          sessionId: sessionIdRef.current
        })
      });
      const data = await res.json();
      
      if (data.texte) {
        let botText = data.texte;
        let isFin = false;
        if (botText.includes('[FIN_CONVERSATION]')) {
          botText = botText.replace('[FIN_CONVERSATION]', '').trim();
          isFin = true;
        }
        
        const finalMessages = [...newMessages];
        if (botText) {
          finalMessages.push({ role: 'assistant', content: botText });
        }
        setChatMessages(finalMessages);
        
        if (isFin) {
          endConversationAndSummarize(finalMessages);
          setTimeout(() => {
            setIsChatOpen(false);
          }, 3000);
        }
      } else {
        setChatMessages(prev => [...prev, { role: 'assistant', content: "Désolé, je rencontre un problème de connexion. Je laisse un message au patron." }]);
      }
    } catch {
      setChatMessages(prev => [...prev, { role: 'assistant', content: "Erreur de réseau." }]);
    }
    setIsLoading(false);
  };

  const displayName = clientData?.nom || "Jean Dupont";
  const initials = displayName.substring(0, 2).toUpperCase();
  const displayChantier = chantierData?.nom || "Rénovation Façade HPL";
  const displayAddress = chantierData?.adresse_chantier || "12 Rue des Lilas, Lyon";

  const [isDevisOpen, setIsDevisOpen] = useState(false);
  /**
   * Preuve affichée au client après sa signature.
   *
   * Elle est conservée localement parce que le tableau `devis` ne porte pas de
   * trace de signature : une ligne yochrome de « signé », sans date ni
   * identifiant, alors que l'OTC a précisément pour objet de rendre la preuve
   * consultable. Le rechargement des documents recharge le STATUT ; cette piece
   * recharge l'IDENTITE de la preuve.
   */
  const [preuveRecue, setPreuveRecue] = useState<PreuveSignature | null>(null);

  /**
   * Ouvrir le parcours de signature d'un devis.
   *
   * Elle ne fait QUE selectionner le devis et ouvrir la modale. Aucun appel
   * reseau ici : la demande de code, la saisie, le trace et la validation sont
   * tous dans `SignatureModal`, qui parle directement aux routes. Une page qui
   * emettrait elle-meme le code ne pourrait pas le faire correctement -- elle
   * n'a pas le devis dans le bon contexte, et surtout elle ouvrirait une
   * fenetre supplementaire pendant laquelle la modale pourrait etre fermee.
   */
  const ouvrirSignature = (devisId: string, numero: string, retenueGarantiePct?: number | null) => {
    setSigningDevis({ id: devisId, numero, retenueGarantiePct });
  };

  /**
   * Le document ouvert porte-t-il deja une signature valide ?
   *
   * LA REPONSE EST RELUE DANS LES DONNEES FRAICHES, pas dans `activeDoc`.
   * `activeDoc` est une COPIE figee au moment du clic : s'appuyer dessus
   * afficherait « en attente de signature » meme apres une signature reussie, et
   * surtout laisserait croire qu'un deuxieme parcours est possible alors que la
   * RPC le refuse.
   *
   * `preuveRecue` ne participate PAS a ce calcul, et c'est volontaire : une
   * reponse de succes affichee mais un statut non encore recharge ne doit pas
   * faire affirmatif ce que la base dit encore. Le rechargement est une question
   * d'affichage ; le statut fait foi.
   */
  const statutDuDoc = useMemo(() => {
    if (!activeDoc) return null;
    if (activeDoc.kind === 'facture') {
      return facturesData.find((f) => f.id === activeDoc.id)?.statut ?? null;
    }
    return devisData.find((d) => d.id === activeDoc.id)?.statut ?? null;
  }, [activeDoc, devisData, facturesData]);

  const docEstSigne = activeDoc
    ? activeDoc.kind === 'facture'
      ? statutDuDoc === 'payee'
      : statutDuDoc === 'signe' || statutDuDoc === 'accepte'
    : false;

  const calculateEstimatedEndDate = () => {
    let endDateStr = chantierData?.date_fin_estimee;
    let endDate: Date;
    
    if (endDateStr) {
      endDate = new Date(endDateStr);
    } else if (chantierData?.created_at) {
      endDate = new Date(chantierData.created_at);
      endDate.setMonth(endDate.getMonth() + 2);
    } else {
      endDate = new Date();
      endDate.setMonth(endDate.getMonth() + 2);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (endDate < today) {
      return "Date à redéfinir";
    }

    return endDate.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  };

  const calculateProgression = () => {
    if (!avancementDetails) return avancement;
    let total = 0;
    let checked = 0;
    
    for (const cat of TASKS_CATEGORIES) {
      for (const t of cat.tasks) {
        total++;
        if (avancementDetails[cat.id]?.[t] === true) {
          checked++;
        }
      }
    }
    return total === 0 ? 0 : Math.round((checked / total) * 100);
  };

  const avancementDynamique = avancementDetails ? calculateProgression() : avancement;

  const renderBadges = () => {
    return TASKS_CATEGORIES.map(cat => {
      let catTotal = cat.tasks.length;
      let catChecked = 0;
      cat.tasks.forEach(t => {
        if (avancementDetails?.[cat.id]?.[t] === true) {
          catChecked++;
        }
      });
      
      let status = "À commencer";
      let colorClass = "text-gray-400";
      let Icon = Clipboard;

      if (catChecked === catTotal && catTotal > 0) {
        status = "Terminée";
        colorClass = "text-[#10B981]";
        Icon = Check;
      } else if (catChecked > 0) {
        status = "En cours";
        colorClass = "text-[#F59E0B]";
        Icon = Wrench;
      }

      return (
        <div
          key={cat.id}
          className={`rounded-xl p-3 flex flex-col items-center justify-center gap-2 text-center border transition-colors ${
            catChecked === catTotal && catTotal > 0
              ? 'bg-emerald-500/10 border-emerald-500/30'
              : catChecked > 0
                ? 'bg-[#D96B27]/10 border-[#D96B27]/30'
                : 'bg-[#27272a] border-[#3f3f46]'
          }`}
        >
          <Icon className={colorClass} size={20} />
          <span className="text-[11px] font-bold text-[#F5EFEA] leading-tight">
            {cat.label}
            <br />
            <span className="text-[10px] font-medium text-[#a1a1aa]">{status}</span>
          </span>
        </div>
      );
    });
  };

  if (isPageLoading) {
    return (
      <div className="min-h-screen bg-[#09090b] flex items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#3f3f46] border-t-[#D96B27]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#09090b] text-[#F5EFEA] pb-[120px] lg:pb-12 font-sans relative">
      <main className="px-4 sm:px-6 lg:px-8 pt-3 lg:pt-6 max-w-6xl mx-auto space-y-5 lg:space-y-6 relative z-10">

        {/* CARTE TITRE */}
        <section className="relative overflow-hidden bg-[#18181b] border border-[#27272a] rounded-2xl p-5 sm:p-6 shadow-xs">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#D96B27] to-transparent"
          />
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 bg-[#D96B27]/15 border border-[#D96B27]/30 text-[#D96B27] px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider mb-3">
                ★ Espace Client BNA
              </span>
              <h1 className="font-bold text-xl sm:text-2xl lg:text-3xl text-[#F5EFEA] mb-1 leading-tight">
                {chantierData?.nom || "Suivi de votre chantier"}
              </h1>
              <p className="text-xs sm:text-sm text-[#a1a1aa] font-medium">
                {chantierData?.adresse_chantier || "Adresse du chantier"}
                {chantierData?.id ? ` • Dossier #${chantierData.id.substring(0, 6).toUpperCase()}` : ""}
              </p>
            </div>

            {/* Actions rapides sur ordinateur */}
            <div className="hidden lg:flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => window.open(`https://wa.me/33600000000?text=${encodeURIComponent('Bonjour BNA Chantier ' + (chantierData?.id?.substring(0,6).toUpperCase() || ''))}`, '_blank')}
                className="bg-gradient-to-r from-[#D96B27] to-[#B85316] hover:from-[#E57732] hover:to-[#C95D1B] text-white rounded-xl px-5 py-3 font-bold text-sm flex items-center gap-2 shadow-lg shadow-[#D96B27]/20 transition cursor-pointer"
              >
                💬 Contacter BNA
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isChatOpen) closeChat();
                  else { setIsChatOpen(true); nouvelleSession(); }
                }}
                className="bg-[#27272a] hover:bg-[#27272a] border border-[#3f3f46] hover:border-[#D96B27]/50 text-[#F5EFEA] rounded-xl px-5 py-3 font-bold text-sm flex items-center gap-2 transition cursor-pointer"
              >
                <span className="text-[#D96B27]">✦</span> Assistant IA
              </button>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
          <div className="lg:col-span-7 space-y-5 lg:space-y-6">

        {/* CARTE PROGRESSION */}
        <section className="bg-[#18181b] border border-[#27272a] rounded-2xl p-5 shadow-xs">
          <div className="flex justify-between items-center mb-4">
            <h2 className="font-bold text-[#F5EFEA]">Progression du chantier</h2>
            <span className="bg-[#D96B27] text-white text-xs sm:text-sm font-bold px-3 py-1 rounded-full shadow-xs">
              {avancementDynamique}%
            </span>
          </div>

          <div className="w-full bg-[#27272a] border border-[#3f3f46] h-3 rounded-full mb-2 overflow-hidden">
            <div
              className="bg-gradient-to-r from-[#D96B27] to-[#E07A38] h-full rounded-full transition-all duration-1000"
              style={{ width: `${avancementDynamique}%` }}
            />
          </div>

          <p className="text-xs text-[#a1a1aa] mb-5">
            {avancementDynamique}% terminé • Estimation fin : {calculateEstimatedEndDate()}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {renderBadges()}
          </div>
        </section>

        {/* DOCUMENTS CARD (Détails du chantier) */}
        <section className="bg-[#18181b] border border-[#27272a] rounded-2xl p-5 shadow-xs">
          <h3 className="font-bold mb-4 text-[#F5EFEA] flex items-center gap-2">
            <FileText size={16} className="text-[#D96B27]" /> Documents &amp; Devis
          </h3>
          <div className="space-y-3">
            {devisData.length === 0 && facturesData.length === 0 ? (
              <p className="text-sm text-[#a1a1aa] italic text-center py-4">Aucun document à signer pour l&apos;instant.</p>
            ) : (
              <>
                {devisData.map((devis) => {
                  const estSigne = devis.statut === 'signe' || devis.statut === 'accepte';
                  const totalHT = (devis.lignes || []).reduce((s, l) => s + l.qte * l.pu_ht, 0);
                  const totalTTC = totalHT * (1 + (devis.tva_pct || 20) / 100);
                  return (
                    <div key={`devis-wrapper-${devis.id}`} className="flex flex-col gap-2">
                    <div
                      onClick={() => { setActiveDoc({ ...devis, kind: 'devis' }); setIsDevisOpen(true); }}
                      className="p-4 flex items-center justify-between gap-3 group cursor-pointer border border-[#3f3f46] hover:border-[#D96B27]/40 rounded-xl bg-[#27272a] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`p-2 rounded-lg border shrink-0 ${estSigne ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' : 'bg-[#D96B27]/15 border-[#D96B27]/30 text-[#D96B27]'}`}>
                          {estSigne ? <CheckCircle2 size={18} /> : <FileText size={18} />}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#F5EFEA] truncate">{devis.numero} – {devis.objet || 'Devis'}</p>
                          {estSigne ? (
                            <p className="text-xs font-semibold text-emerald-300">Statut : Validé et Signé</p>
                          ) : (
                            <p className="text-xs font-semibold text-[#D96B27]">Action requise : En attente de signature</p>
                          )}
                          <p className="text-xs text-[#a1a1aa] mt-0.5">Total TTC : {totalTTC.toFixed(2)} €</p>
                        </div>
                      </div>
                      {estSigne ? (
                        <button className="text-[#a1a1aa] group-hover:text-[#F5EFEA] text-xs font-bold px-3 py-1.5 transition shrink-0">Consulter</button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            ouvrirSignature(devis.id, devis.numero, devis.retenue_garantie_pct);
                          }}
                          className="bg-[#D96B27] hover:bg-[#E07A38] text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow-xs transition shrink-0"
                        >
                          ✍️ Signer par SMS
                        </button>
                      )}
                    </div>

                    {devis.simulation_aides && (
                      <div className="mt-1 p-4 border border-cyan-500/30 rounded-xl bg-cyan-950/30">
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-cyan-300 font-bold text-sm">💡 Simulation de vos aides d&apos;État (MaPrimeRénov&apos; + CEE)</span>
                        </div>
                        <div className="space-y-1.5 text-sm">
                          <div className="flex justify-between text-[#a1a1aa]">
                            <span>Montant global des travaux (TTC)</span>
                            <span className="font-mono">{totalTTC.toFixed(2)} €</span>
                          </div>
                          <div className="flex justify-between text-cyan-300 font-semibold">
                            <span>Prime MaPrimeRénov&apos; (Anah)</span>
                            <span className="font-mono">- {devis.simulation_aides.primeAnah.toFixed(2)} €</span>
                          </div>
                          <div className="flex justify-between text-cyan-300 font-semibold">
                            <span>Prime CEE</span>
                            <span className="font-mono">- {devis.simulation_aides.primeCEE.toFixed(2)} €</span>
                          </div>
                          <div className="flex justify-between text-cyan-300 font-semibold">
                            <span>Primes estimées (Plafond Légal inclus)</span>
                            <span className="font-mono">- {devis.simulation_aides.totalAides.toFixed(2)} €</span>
                          </div>
                          <div className="h-px bg-cyan-500/20 my-1" />
                          <div className="flex justify-between font-bold text-[#F5EFEA] text-base">
                            <span>Reste à charge net</span>
                            <span className="font-mono text-cyan-200">{devis.simulation_aides.resteACharge.toFixed(2)} €</span>
                          </div>
                        </div>
                        <p className="text-[10px] text-[#a1a1aa] mt-3 italic leading-tight">
                          Ce reste à charge peut être financé par un Éco-Prêt à Taux Zéro (Éco-PTZ). Rapprochez-vous de votre conseiller BNA.
                        </p>
                      </div>
                    )}
                  </div>
                  );
                })}
                
                {facturesData.map((facture) => {
                  const estPayee = facture.statut === 'payee';
                  const totalHT = (facture.lignes || []).reduce((s, l) => s + l.qte * l.pu_ht, 0);
                  const totalTTC = totalHT * (1 + (facture.tva_pct || 20) / 100);
                  return (
                    <div
                      key={`facture-${facture.id}`}
                      onClick={() => { setActiveDoc({ ...facture, kind: 'facture' }); setIsDevisOpen(true); }}
                      className="p-4 flex items-center justify-between gap-3 group cursor-pointer border border-[#3f3f46] hover:border-[#D96B27]/40 rounded-xl bg-[#27272a] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`p-2 rounded-lg border shrink-0 ${estPayee ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' : 'bg-[#D96B27]/15 border-[#D96B27]/30 text-[#D96B27]'}`}>
                          {estPayee ? <CheckCircle2 size={18} /> : <FileText size={18} />}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#F5EFEA] truncate">{facture.numero} – {facture.objet || 'Facture'}</p>
                          {estPayee ? (
                            <p className="text-xs font-semibold text-emerald-300">Statut : Réglée / Complétée</p>
                          ) : (
                            <p className="text-xs font-semibold text-[#D96B27]">Action requise : À régler</p>
                          )}
                          <p className="text-xs text-[#a1a1aa] mt-0.5">Total TTC : {totalTTC.toFixed(2)} €</p>
                        </div>
                      </div>
                      {estPayee ? (
                        <button className="text-[#a1a1aa] group-hover:text-[#F5EFEA] text-xs font-bold px-3 py-1.5 transition shrink-0">Consulter</button>
                      ) : (
                        <button className="bg-[#D96B27] hover:bg-[#E07A38] text-white text-xs font-bold px-3 py-1.5 rounded-xl shadow-xs transition shrink-0">Consulter</button>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </section>

        {/* RAPPORTS HEBDOMADAIRES */}
        {rapportsClient.length > 0 && (
          <section className="bg-[#18181b] border border-[#27272a] rounded-2xl p-5 shadow-xs">
            <h3 className="font-bold mb-4 text-[#F5EFEA] flex items-center gap-2">
              <Clipboard size={16} className="text-[#D96B27]" /> Rapports hebdomadaires
            </h3>
            <div className="space-y-3">
              {rapportsClient.map((rapport) => {
                const snapshot = analyserSnapshot(rapport.contenu);
                const delta = snapshot?.avancement.delta ?? 0;
                const photo = snapshot?.photos?.[0];
                return (
                  <button
                    key={rapport.id}
                    type="button"
                    onClick={() => {
                      if (snapshot) {
                        setApercuRapport({ titre: rapport.semaine_label, snapshot });
                      }
                    }}
                    className="w-full p-4 flex items-center justify-between gap-3 group cursor-pointer border border-[#3f3f46] hover:border-[#D96B27]/40 rounded-xl bg-[#27272a] text-left transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {photo ? (
                        <div className="w-14 h-14 rounded-lg overflow-hidden border border-[#27272a] shrink-0 bg-[#18181b]">
                          <Image
                            src={photo.url}
                            alt={photo.legende || "Photo de chantier"}
                            width={112}
                            height={112}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="w-14 h-14 rounded-lg border border-[#27272a] bg-[#18181b] flex items-center justify-center shrink-0">
                          <FileText size={20} className="text-[#D96B27]" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#F5EFEA] truncate">{rapport.semaine_label}</p>
                        <p className="text-xs font-semibold text-[#D96B27]">
                          Avancement : +{delta} point{Math.abs(delta) > 1 ? "s" : ""}
                        </p>
                      </div>
                    </div>
                    <span className="text-[#a1a1aa] group-hover:text-[#F5EFEA] text-xs font-bold px-3 py-1.5 shrink-0 transition-colors">Consulter</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* COLONNE DROITE (Ordi) : Photos, Intempéries, Prochaines étapes */}
        </div>
          <div className="lg:col-span-5 space-y-5 lg:space-y-6 lg:sticky lg:top-6">

        {/* PHOTOS RÉCENTES */}
        {photos.length > 0 && (
          <section className="bg-[#18181b] border border-[#27272a] rounded-2xl p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-[#F5EFEA] flex items-center gap-2">
                <Camera size={16} className="text-[#D96B27]" /> Photos récentes
              </h3>
              <span className="text-xs text-[#a1a1aa] font-medium">
                {photos.length} photo{photos.length > 1 ? 's' : ''}
              </span>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1 sm:grid sm:grid-cols-2 sm:overflow-visible sm:pb-0 sm:mx-0 sm:px-0" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
              {photos.map((photo) => (
                <div
                  key={photo.id}
                  className="shrink-0 w-[140px] sm:w-full cursor-pointer group"
                  onClick={() => setLightboxPhoto(photo)}
                >
                  <div className="w-[140px] h-[140px] sm:w-full sm:h-36 rounded-xl overflow-hidden border border-[#27272a] group-hover:border-[#D96B27]/50 transition-colors shadow-xs">
                    <Image src={photo.url_image} alt={photo.titre} className="w-full h-full object-cover" width={240} height={180} />
                  </div>
                  <p className="text-[11px] font-semibold text-[#a1a1aa] group-hover:text-[#F5EFEA] mt-1.5 truncate text-center transition-colors">
                    {photo.titre}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* INTEMPÉRIES (justificatifs auto) */}
        <section className="bg-[#18181b] border border-[#27272a] rounded-2xl p-5 shadow-xs">
          <h3 className="font-bold mb-1 text-[#F5EFEA] flex items-center gap-2">
            <CloudRain size={16} className="text-[#D96B27]" /> Intempéries &amp; justificatifs
          </h3>
          <p className="text-xs text-[#a1a1aa] mb-4">Arrêts de chantier dus à la météo, relevés automatiquement — envoyables à votre assurance en cas de besoin.</p>
          {intemperies.filter((intemp) => intemp.jour_arrete === true).length === 0 ? (
            <div className="p-3.5 rounded-xl border border-[#3f3f46] bg-[#27272a]">
              <p className="text-sm font-semibold text-[#a1a1aa]">Aucun arrêt météo signalé à ce jour.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {intemperies.filter((intemp) => intemp.jour_arrete === true).map((intemp) => {
                const dateLabel = intemp.cree_le
                  ? new Date(intemp.cree_le).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" })
                  : "—";
                return (
                  <div
                    key={intemp.id}
                    className="p-3.5 rounded-xl border bg-[#D96B27]/10 border-[#D96B27]/30 flex items-start gap-3"
                  >
                    <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-[#D96B27] text-white">
                      <CloudRain size={18} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#F5EFEA]">
                        Chantier à l&apos;arrêt le {dateLabel}
                      </p>
                      <p className="text-xs text-[#a1a1aa] mt-0.5">{intemp.motif}</p>
                      <p className="text-[11px] font-semibold text-[#D96B27] mt-1">
                        {intemp.numero ? `Justificatif ${intemp.numero} — ` : ""}Reprise prévue dès la fin des intempéries.
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* PROCHAINES ETAPES */}
        <section className="bg-[#18181b] border border-[#27272a] rounded-2xl p-5 shadow-xs">
          <h3 className="font-bold mb-4 text-[#F5EFEA] flex items-center gap-2">
            <Clock size={16} className="text-[#D96B27]" /> Prochaines étapes
          </h3>
          <div className="space-y-2.5">
            <div className="flex items-center gap-3 p-3 bg-[#27272a] rounded-xl border border-[#3f3f46]">
              <div className="w-7 h-7 rounded-full bg-[#D96B27]/15 flex items-center justify-center font-bold text-[#D96B27] text-xs border border-[#D96B27]/30">1</div>
              <p className="text-sm font-semibold text-[#F5EFEA]">Approvisionnement et préparation du chantier</p>
            </div>
            <div className="flex items-center gap-3 p-3 bg-[#27272a] rounded-xl border border-[#3f3f46]">
              <div className="w-7 h-7 rounded-full bg-[#D96B27]/15 flex items-center justify-center font-bold text-[#D96B27] text-xs border border-[#D96B27]/30">2</div>
              <p className="text-sm font-semibold text-[#F5EFEA]">Réalisation et contrôle qualité des ouvrages</p>
            </div>
            <div className="flex items-center gap-3 p-3 bg-[#27272a]/60 rounded-xl border border-dashed border-[#3f3f46] opacity-70">
              <div className="w-7 h-7 rounded-full bg-white/5 flex items-center justify-center font-bold text-[#a1a1aa] text-xs border border-[#27272a]">3</div>
              <p className="text-sm font-semibold text-[#a1a1aa]">Nettoyage du chantier et réception</p>
            </div>
          </div>
        </section>
          </div>
        </div>
      </main>

      {/* LIGHTBOX */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-[10000] bg-black/95 flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxPhoto(null)}
        >
          <button
            onClick={() => setLightboxPhoto(null)}
            className="absolute top-5 right-5 w-10 h-10 bg-white/10 rounded-full flex items-center justify-center text-white hover:bg-white/20 transition"
          >
            <X size={22} />
          </button>
          <Image
            src={lightboxPhoto.url_image}
            alt={lightboxPhoto.titre}
            width={1200}
            height={900}
            className="max-w-full max-h-[80vh] w-auto h-auto rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <div className="mt-4 text-center">
            <p className="text-white font-bold text-base">{lightboxPhoto.titre}</p>
            <p className="text-white/50 text-xs mt-1">
              {new Date(lightboxPhoto.date_ajout).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
          </div>
        </div>
      )}

      {/* Chatbot Interface - Bottom Sheet (mobile) / Widget flottant (ordi) */}
      <div 
        className={`fixed inset-0 bg-black/60 backdrop-blur-sm z-[9998] transition-opacity duration-300 ${isChatOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} 
        onClick={closeChat}
      />

      {/* Drawer */}
      <div className={`fixed bottom-0 left-0 right-0 sm:left-auto sm:right-6 sm:bottom-6 sm:w-[420px] h-[85vh] sm:h-[620px] max-h-[800px] bg-[#18181b] border-t sm:border border-[#3f3f46] rounded-t-[28px] sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden transition-all duration-300 z-[9999] ${isChatOpen ? 'translate-y-0 opacity-100' : 'translate-y-full sm:translate-y-6 sm:opacity-0 sm:pointer-events-none'}`}>
        <div className="bg-[#27272a] border-b border-[#3f3f46] text-[#F5EFEA] p-5 flex justify-between items-center rounded-t-[28px] sm:rounded-t-2xl">
          <div className="flex items-center gap-2.5">
            <span className="text-[#D96B27] text-xl">✦</span>
            <span className="font-bold text-lg">Assistant IA BNA</span>
          </div>
          <button onClick={closeChat} className="text-[#a1a1aa] hover:text-white transition cursor-pointer w-8 h-8 flex items-center justify-center bg-white/10 rounded-full">
            <X size={20} />
          </button>
        </div>
        
        <div className="flex-1 p-5 overflow-y-auto bg-[#27272a] flex flex-col gap-4 custom-scrollbar" style={{ scrollbarWidth: 'thin', scrollbarColor: '#3a302a #120F0D' }}>
          {chatMessages.map((msg, idx) => (
            <div key={idx} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div className={`px-4 py-3 rounded-2xl max-w-[85%] text-[15px] ${msg.role === 'user' ? 'bg-[#D96B27] text-white rounded-br-sm' : 'bg-[#18181b] border border-[#27272a] text-[#F5EFEA] rounded-bl-sm shadow-xs'}`}>
                {msg.content}
              </div>
            </div>
          ))}
          {isLoading && (
            <div className="flex flex-col items-start">
              <div className="px-4 py-3 rounded-2xl bg-[#18181b] border border-[#27272a] text-[#a1a1aa] rounded-bl-sm flex gap-1.5 shadow-xs">
                <div className="w-2 h-2 bg-[#D96B27] rounded-full animate-bounce"></div>
                <div className="w-2 h-2 bg-[#D96B27] rounded-full animate-bounce" style={{ animationDelay: '0.15s' }}></div>
                <div className="w-2 h-2 bg-[#D96B27] rounded-full animate-bounce" style={{ animationDelay: '0.3s' }}></div>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <form onSubmit={handleSendMessage} className="p-4 pb-6 bg-[#18181b] border-t border-[#27272a] flex gap-3">
          <input 
            type="text" 
            placeholder="Posez votre question..." 
            className="flex-1 bg-[#27272a] border border-[#3f3f46] focus:border-[#D96B27] focus:ring-1 focus:ring-[#D96B27] text-[#F5EFEA] placeholder:text-[#a1a1aa] rounded-full px-5 py-3 text-[15px] outline-none transition"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
          />
          <button 
            type="submit" 
            disabled={!inputValue.trim() || isLoading}
            className="bg-[#D96B27] hover:bg-[#E07A38] disabled:opacity-50 text-white w-12 h-12 rounded-full flex items-center justify-center transition cursor-pointer shadow-md shrink-0"
          >
            <Send size={20} />
          </button>
        </form>
      </div>

      {/* Footer fixe mobile uniquement (sur ordi, boutons intégrés dans l'en-tête) */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-[#09090b]/95 backdrop-blur-md border-t border-[#27272a] h-[96px] px-4 flex items-center gap-3 z-50">
        <button 
          onClick={() => window.open(`https://wa.me/33600000000?text=${encodeURIComponent('Bonjour BNA Chantier ' + (chantierData?.id?.substring(0,6).toUpperCase() || ''))}`, '_blank')}
          className="flex-1 bg-gradient-to-r from-[#D96B27] to-[#B85316] hover:from-[#E57732] hover:to-[#C95D1B] text-white rounded-full h-[54px] font-bold text-[15px] flex items-center justify-center gap-2 shadow-lg shadow-[#D96B27]/20 transition"
        >
          💬 Contacter BNA
        </button>
        <button 
          onClick={() => {
            if (isChatOpen) closeChat();
            else { setIsChatOpen(true); nouvelleSession(); }
          }}
          className="flex-1 bg-[#18181b] hover:bg-[#27272a] border border-[#3f3f46] hover:border-[#D96B27]/50 text-[#F5EFEA] rounded-full h-[54px] font-bold text-[15px] flex items-center justify-center gap-2 shadow-lg transition"
        >
          <span className="text-[#D96B27]">✦</span> Assistant IA
        </button>
      </div>

      {/* Signature / Document Modal */}
      {isDevisOpen && (
        <div className="fixed inset-0 z-[9999] bg-black/80 flex flex-col items-center justify-center p-4 backdrop-blur-sm">
          <div className="w-full max-w-4xl bg-[#18181b] border border-[#27272a] rounded-3xl overflow-y-auto shadow-2xl flex flex-col max-h-[90vh]">

            {/* En-tête */}
            <div className="p-4 bg-[#27272a] border-b border-[#3f3f46] text-[#F5EFEA] flex justify-between items-center rounded-t-3xl">
              <h2 className="font-bold">{docEstSigne ? "Document Signé" : "Signature du document"}</h2>
              <button onClick={() => setIsDevisOpen(false)} className="text-[#a1a1aa] hover:text-white transition">
                <X size={24} />
              </button>
            </div>

            {/* Récapitulatif devis — toujours visible */}
            <div className="p-5 sm:p-6 bg-[#27272a] border-b border-[#3f3f46] overflow-y-auto space-y-4">
              {entreprise && activeDoc && (
                <div className="bg-white rounded-xl overflow-hidden shadow-sm">
                  <DocumentPDF 
                    doc={activeDoc} 
                    entreprise={entreprise} 
                    client={clientData || { nom: 'Client', societe: null, adresse_facturation: null, code_postal: null, ville: null, tel: null, email: null }} 
                  />
                </div>
              )}

              {docEstSigne && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-start gap-3 bg-emerald-500/15 text-emerald-300 p-4 rounded-xl border border-emerald-500/30">
                    <CheckCircle2 size={22} className="text-emerald-400 mt-0.5 shrink-0" />
                    <p className="text-sm font-medium">Ce document a été validé. L&apos;équipe BNA s&apos;occupe de la suite !</p>
                  </div>
                  {preuveRecue && (
                    <dl className="rounded-xl border border-emerald-500/30 bg-[#18181b] p-3 text-[11px] text-[#a1a1aa]">
                      {preuveRecue.signedAt && (
                        <div className="flex justify-between gap-2 py-0.5">
                          <dt>Signé le</dt>
                          <dd className="font-mono text-[#F5EFEA]">
                            {new Date(preuveRecue.signedAt).toLocaleString('fr-FR')}
                          </dd>
                        </div>
                      )}
                      {preuveRecue.signatureId && (
                        <div className="py-0.5">
                          <dt className="mb-0.5">Référence de la signature</dt>
                          <dd className="break-all font-mono text-[10px] text-[#a1a1aa]">
                            {preuveRecue.signatureId}
                          </dd>
                          <dd className="mt-0.5 text-[10px] text-[#a1a1aa]">
                            Identifiant de la preuve dans le registre BNA, à
                            conserver : il désigne cette signature précise en cas de
                            litige.
                          </dd>
                        </div>
                      )}
                      {preuveRecue.devisEmpreinteSha256 && (
                        <div className="py-0.5">
                          <dt className="mb-0.5">Empreinte du document</dt>
                          <dd className="break-all font-mono text-[10px] text-[#a1a1aa]">
                            {preuveRecue.devisEmpreinteSha256}
                          </dd>
                        </div>
                      )}
                    </dl>
                  )}
                  <button className="flex items-center justify-center gap-2 w-full py-3 bg-[#D96B27] hover:bg-[#E07A38] text-white rounded-xl font-bold transition">
                    <Download size={18} />
                    Télécharger le document signé (PDF)
                  </button>
                </div>
              )}

              {!docEstSigne && (
                <p className="text-xs text-[#a1a1aa] italic">
                  {activeDoc?.kind === 'devis'
                    ? `Je soussigné(e) ${displayName}, donne mon bon pour accord.`
                    : "Cette facture est à régler : son statut « réglée » sera confirmé par votre artisan ou le service de paiement."}
                </p>
              )}
            </div>

            {!docEstSigne && activeDoc?.kind === 'devis' && (
              <div className="p-5 sm:p-6 flex flex-col gap-3 bg-[#18181b]">
                <div className="rounded-xl border border-[#3f3f46] bg-[#27272a] p-3 text-xs text-[#a1a1aa] space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-[#F5EFEA]">
                    <FileText size={14} className="text-[#D96B27]" />
                    <span>Conditions Générales de Vente (CGV)</span>
                  </div>
                  <p className="text-[11px] text-[#a1a1aa]">
                    Les travaux sont régis par les CGV annexées (Page 2 ci-dessus), incluant l&apos;Article 7 relatif à la retenue de garantie (Loi n° 71-584).
                  </p>
                </div>
                <p className="text-sm text-[#a1a1aa]">
                  Pour signer ce devis, vous allez recevoir un code par SMS sur le
                  numéro vérifié de ce chantier, puis y apposer votre signature.
                </p>
                <button
                  type="button"
                  onClick={() => ouvrirSignature(activeDoc.id, activeDoc.numero, activeDoc.retenue_garantie_pct)}
                  className="w-full flex items-center justify-center gap-2 py-4 rounded-xl bg-gradient-to-r from-[#D96B27] to-[#B85316] hover:from-[#E57732] hover:to-[#C95D1B] text-white font-bold text-base transition-all shadow-lg shadow-[#D96B27]/20"
                >
                  <PenLine size={18} />
                  Recevoir le code et signer
                </button>
                <p className="text-[11px] text-[#a1a1aa] text-center">
                  La signature est enregistrée avec la date, l&apos;heure et une
                  empreinte du document. Elle ne peut pas être refaite.
                </p>
              </div>
            )}

          </div>
        </div>
      )}

    {/* Parcours de signature — demande OTP, saisie, canvas, preuve.
          Monte au-dessus de l'apercu (z-10002 contre z-9999) parce qu'il doit
          pouvoir s'ouvrir depuis l'apercu du devis, sans le fermer d'abord.

          Le `key` force le remontage a chaque ouverture : sans lui, changer de
          devis sans fermer la modale laisserait l'etape, le code et surtout le
          canvas precedents dans le composant, et le client signerait le devis
          A avec la signature du devis B. */}
      {signingDevis && (
        <SignatureModal
          key={signingDevis.id}
          codeAcces={codeAcces}
          devisId={signingDevis.id}
          numero={signingDevis.numero}
          retenueGarantiePct={signingDevis.retenueGarantiePct}
          onClose={() => setSigningDevis(null)}
          onSuccess={(preuve) => {
            setPreuveRecue(preuve);
            void rechargerDocuments();
          }}
        />
      )}

    {/* Overlay : rapport hebdomadaire (rendu clair, imprimable) */}
      {apercuRapport && (
        <div className="fixed inset-0 z-[10001] overflow-y-auto bg-black/80 p-4 sm:p-6 print:overflow-visible print:bg-white print:p-0">
          <style>{STYLES_PRINT_RAPPORT}</style>

          <div className="mx-auto mb-4 flex max-w-[860px] items-center justify-between gap-3 print:hidden">
            <h2 className="font-bold text-white">{apercuRapport.titre}</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { void preparerEtImprimer(); }}
                className="bg-[#D96B27] text-white text-xs font-bold px-4 py-2 rounded-xl shadow-xs transition hover:bg-[#E07A38] flex items-center gap-1.5"
              >
                <Printer size={14} />
                Imprimer / PDF
              </button>
              <button
                type="button"
                onClick={() => setApercuRapport(null)}
                className="bg-white/10 text-white text-xs font-bold px-4 py-2 rounded-lg transition hover:bg-white/20 flex items-center gap-1.5"
              >
                <X size={14} />
                Fermer
              </button>
            </div>
          </div>

          <RapportClientPrint
            snapshot={apercuRapport.snapshot}
            semaineLabel={apercuRapport.titre}
            entreprise={entreprise}
          />
        </div>
      )}

    </div>
  );
}