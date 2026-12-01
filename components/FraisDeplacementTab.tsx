"use client";
import React, { useEffect, useRef, useState } from "react";
import { useDeplacements } from "@/hooks/useDeplacements";
import { MapPin, Calculator, Trash2, Car, Link as LinkIcon, CheckCircle } from "lucide-react";
import { Surface } from "@/components/ui/Surface";
import { fmtEuro } from "@/lib/financeCalculs";

export default function FraisDeplacementTab({
  chantierId,
  adresseChantier,
  adresseDepartDefaut = null,
  devisLikables = []
}: {
  chantierId: string;
  adresseChantier: string | null;
  // Adresse de départ proposée, lue par la PAGE dans les Paramètres
  // (`entreprise_settings`) : ce composant ne lit aucune donnée par lui-même.
  // `null`/absente = aucune adresse enregistrée, et le champ reste vide.
  adresseDepartDefaut?: string | null;
  // Devis que la RPC lier_deplacement_devis acceptera réellement : ceux dont
  // chantier_id vaut exactement celui du chantier courant. La page les filtre
  // déjà ainsi. Ne pas élargir à « les devis du client » — la RPC rejette
  // alors avec « Le devis et le déplacement n'appartiennent pas au même
  // chantier », ce qui est une impasse pour l'utilisateur.
  // Contrat MINIMAL : l'identifiant (clé React + valeur de l'option) et le
  // numéro (libellé) suffisent, le composant ne dépend pas du type privé
  // `DevisLie` d'une autre page pour deux champs.
  devisLikables?: { id: string; numero: string }[];
}) {
  const {
    historique,
    isLoadingHistorique,
    errorHistorique,
    evaluerTrajet,
    isEvaluating,
    evalError,
    evaluation,
    enregistrerDeplacement,
    isSaving,
    saveError,
    supprimerDeplacement,
    lierAuDevis,
    isLinking,
    resetEvaluation
  } = useDeplacements(chantierId);

  const [adresseDepart, setAdresseDepart] = useState("");
  const [adresseArrivee, setAdresseArrivee] = useState(adresseChantier || "");
  const [selectedDevisId, setSelectedDevisId] = useState<Record<string, string>>({});

  // L'utilisateur a-t-il PRIS LA MAIN sur le champ de départ ? Une fois que
  // c'est vrai, plus rien ne doit écraser sa saisie — pas même l'adresse des
  // Paramètres qui arrive après coup.
  const departSaisi = useRef(false);

  // L'adresse des Paramètres est lue de façon ASYNCHRONE par la page : la prop
  // est donc `null` au premier rendu, puis renseignée. `useState` ne lit sa
  // valeur initiale qu'une seule fois — sans cet effet, le champ ne se
  // préremplirait jamais et la correction serait invisible.
  //
  // La garde `!departSaisi.current` est ce qui rend le champ réellement
  // EDITABLE : entre le montage et la fin de la lecture, l'utilisateur peut
  // deja saisir son adresse pour un trajet exceptionnel, et elle doit survivre.
  useEffect(() => {
    if (adresseDepartDefaut && !departSaisi.current) {
      setAdresseDepart(adresseDepartDefaut);
    }
  }, [adresseDepartDefaut]);

  const totalHT = historique.reduce((acc, curr) => acc + (curr.montant_ht || 0), 0);

  const handleEvaluer = () => {
    if (!adresseDepart.trim() || !adresseArrivee.trim()) return;
    evaluerTrajet(adresseDepart, adresseArrivee);
  };

  const handleEnregistrer = () => {
    enregistrerDeplacement(adresseDepart, adresseArrivee).then(() => {
      resetEvaluation();
    });
  };

  const handleDelete = (id: string, devisId: string | null) => {
    if (devisId) {
      alert("Action impossible : déplacement déjà lié au devis.");
      return;
    }
    if (window.confirm("Voulez-vous vraiment supprimer ce déplacement ?")) {
      supprimerDeplacement(id);
    }
  };

  const handleLier = (deplacementId: string) => {
    const devisId = selectedDevisId[deplacementId];
    if (!devisId) return;
    if (window.confirm("Voulez-vous vraiment inclure ce déplacement dans le devis sélectionné ? Cette action est irréversible.")) {
      lierAuDevis(deplacementId, devisId);
    }
  };

  const handleChangeInput = (e: React.ChangeEvent<HTMLInputElement>, setter: React.Dispatch<React.SetStateAction<string>>, avantSaisie?: () => void) => {
    avantSaisie?.();
    setter(e.target.value);
    if (evaluation) resetEvaluation();
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mt-4">
      {/* Colonne Gauche : Évaluation */}
      <Surface className="p-6 shadow-sm space-y-6">
        <h3 className="text-lg font-semibold text-white flex items-center gap-2">
          <MapPin className="w-5 h-5 text-gray-400" /> 
          Calculer un trajet
        </h3>
        
        <div className="space-y-4">
          <div>
            <label className="block text-sm text-gray-400 mb-1">Adresse de départ (Entrepôt/Domicile)</label>
            <input
              type="text"
              value={adresseDepart}
              onChange={(e) => handleChangeInput(e, setAdresseDepart, () => { departSaisi.current = true; })}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-lg px-4 py-2 text-white placeholder-gray-500 focus:border-red-500 focus:ring-1 focus:ring-red-500 outline-none transition-all"
              placeholder="Ex: 12 rue de la Paix, Paris"
            />
            {/* Indication d'ORIGINE, pas une aide à la saisie : elle ne
                s'affiche que tant que la valeur affichée est encore
                exactement celle des Paramètres. Dès que l'utilisateur la
                remplace, l'affirmation deviendrait fausse et le texte doit
                disparaître. Comparer à `adresseDepartDefaut` suffit — aucun
                état supplémentaire, aucune minuterie — et la course (saisie
                avant la fin de la lecture) est déjà couverte : dans ce cas la
                saisie de l'utilisateur diffère de la valeur des Paramètres. */}
            {adresseDepartDefaut && adresseDepart === adresseDepartDefaut && (
              <p className="text-xs text-gray-500 mt-0.5">
                Adresse de départ récupérée depuis vos paramètres
              </p>
            )}
          </div>
          <div>
            <label className="block text-sm text-gray-400 mb-1">Adresse du chantier (Arrivée)</label>
            <input
              type="text"
              value={adresseArrivee}
              onChange={(e) => handleChangeInput(e, setAdresseArrivee)}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-lg px-4 py-2 text-white placeholder-gray-500 focus:border-red-500 focus:ring-1 focus:ring-red-500 outline-none transition-all"
              placeholder="Adresse du chantier"
            />
          </div>

          {evalError && (
            <div className="text-red-500 text-sm bg-red-500/10 p-3 rounded-lg border border-red-500/20">
              {evalError}
            </div>
          )}

          <button
            onClick={handleEvaluer}
            disabled={isEvaluating || !adresseDepart.trim() || !adresseArrivee.trim()}
            className="w-full bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-white font-medium py-2 rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <Calculator className="w-4 h-4" />
            {isEvaluating ? "Calcul en cours..." : "Calculer le trajet"}
          </button>
        </div>

        {evaluation && (
          <div className="bg-green-500/10 border border-green-500/20 rounded-lg p-4 space-y-4">
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-gray-400 block">Distance (Aller-retour)</span>
                <span className="text-white font-medium">{evaluation.distanceAllerKm + evaluation.distanceRetourKm} km</span>
              </div>
              <div>
                <span className="text-gray-400 block">Tarif applicable</span>
                <span className="text-white font-medium">{fmtEuro(evaluation.tarifKm)}/km</span>
              </div>
              <div className="col-span-2 pt-2 border-t border-green-500/20">
                <span className="text-gray-400 block">Montant estimé HT</span>
                <span className="text-green-400 text-xl font-bold">{fmtEuro(evaluation.montantHt)}</span>
              </div>
            </div>

            {(evaluation.libelleDepart || evaluation.libelleArrivee) && (
              <div className="text-xs text-gray-400 border-t border-green-500/20 pt-3 space-y-1">
                <p className="text-gray-500">
                  Lieux retenus pour le calcul — vérifie que ce sont bien les tiens :
                </p>
                {evaluation.libelleDepart && <p>Départ : {evaluation.libelleDepart}</p>}
                {evaluation.libelleArrivee && <p>Arrivée : {evaluation.libelleArrivee}</p>}
              </div>
            )}

            {saveError && (
              <div className="text-red-500 text-sm bg-red-500/10 p-2 rounded-lg border border-red-500/20 mt-2">
                {saveError}
              </div>
            )}

            <button
              onClick={handleEnregistrer}
              disabled={isSaving}
              className="w-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-bold py-2 rounded-lg shadow-lg transition-all"
            >
              {isSaving ? "Enregistrement..." : "Enregistrer ce déplacement"}
            </button>
          </div>
        )}
      </Surface>

      {/* Colonne Droite : Historique */}
      <Surface className="p-6 shadow-sm flex flex-col min-h-[300px]">
        <div className="flex justify-between items-center mb-6">
          <h3 className="text-lg font-semibold text-white flex items-center gap-2">
            <Car className="w-5 h-5 text-gray-400" /> 
            Historique
          </h3>
          <div className="text-right">
            <span className="text-sm text-gray-400 block">Total engagé HT</span>
            <span className="text-white font-bold text-lg">{fmtEuro(totalHT)}</span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {isLoadingHistorique ? (
            <div className="text-gray-500 text-sm text-center py-8 animate-pulse">Chargement de l'historique...</div>
          ) : errorHistorique ? (
            <div className="text-red-500 text-sm text-center py-8">{errorHistorique}</div>
          ) : historique.length === 0 ? (
            <div className="text-gray-500 text-sm text-center py-8">Aucun déplacement enregistré pour ce chantier.</div>
          ) : (
            <div className="space-y-3">
              {historique.map((dep) => (
                <div key={dep.id} className="bg-[#27272a] p-4 rounded-lg flex flex-col gap-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-white text-sm font-medium">{new Date(dep.date).toLocaleDateString("fr-FR")}</div>
                      <div className="text-gray-400 text-xs">{(dep.distance_aller_km + dep.distance_retour_km)} km à {fmtEuro(dep.tarif_km)}/km</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-white font-bold">{fmtEuro(dep.montant_ht)}</span>
                      {/* Toujours visible. Avant : `md:opacity-0 md:group-hover:opacity-100`,
                          ce qui le rendait invisible au repos sur ordinateur (mobile
                          était servi par `opacity-100`) ; et conditionné à `!dep.devis_id`,
                          ce qui le faisait disparaître des lignes liées à un devis.
                          Sur ces lignes le bouton reste là mais handleDelete refuse,
                          avec un message expliquant pourquoi. */}
                      <button
                        onClick={() => handleDelete(dep.id, dep.devis_id)}
                        className="text-gray-400 hover:text-red-400 transition-colors p-1 shrink-0"
                        title="Supprimer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Zone liaison devis */}
                  <div className="pt-2 border-t border-[#27272a]">
                    {dep.devis_id ? (
                      <div className="flex items-center gap-1.5 text-xs text-green-400 font-medium">
                        <CheckCircle className="w-3.5 h-3.5" />
                        Inclus dans devis
                      </div>
                    ) : devisLikables.length === 0 ? (
                      // Aucun devis sur ce chantier : proposer un sélecteur vide
                      // force l'utilisateur à choisir "-- Lier à un devis --",
                      // bouton Lier inactif, sans explication. La RPC refuserait
                      // de toute façon. On dit la cause, et on ne propose rien.
                      <p className="text-xs text-gray-500">
                        Aucun devis n’est rattaché à ce chantier, impossible d’y rattacher
                        ce déplacement.
                      </p>
                    ) : (
                      <div className="flex items-center gap-2">
                        <select
                          className="text-xs bg-[#18181b] text-white border border-[#27272a] rounded px-2 py-1 outline-none focus:border-gray-400"
                          value={selectedDevisId[dep.id] || ""}
                          onChange={(e) => setSelectedDevisId(prev => ({ ...prev, [dep.id]: e.target.value }))}
                        >
                          <option value="">-- Lier à un devis --</option>
                          {devisLikables.map(d => (
                            <option key={d.id} value={d.id}>{d.numero || "Devis sans numéro"}</option>
                          ))}
                        </select>
                        <button
                          onClick={() => handleLier(dep.id)}
                          disabled={!selectedDevisId[dep.id] || isLinking}
                          className="text-xs bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-white px-3 py-1 rounded transition-colors flex items-center gap-1.5"
                        >
                          <LinkIcon className="w-3 h-3" />
                          Lier
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Surface>
    </div>
  );
}
