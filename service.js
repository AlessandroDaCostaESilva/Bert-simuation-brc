import { useState, useEffect, useCallback } from "react";
import RecommendationService from "../api/services/RecommendationService";

// cosine
function cosineSimilarity(a = [], b = []) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function penaltyForMissingFields(user) {
  let penalty = 0;

  if (!user.bio || user.bio.trim().length === 0) penalty += 15;
  if (!user.skills || user.skills.length === 0) penalty += 8;
  if (!user.interests || user.interests.length === 0) penalty += 8;

  return penalty; // número total da penalidade
}

// ----------- REASONS (inclui bio agora) -----------
function calculateReasons(userA, userB, allEmbeddings) {
  const skillsA = userA.skills || [];
  const skillsB = userB.skills || [];
  const interestsA = userA.interests || [];
  const interestsB = userB.interests || [];

  const reasons = [];

  // ---- BIO REASON ----
  if (userA.bio && userB.bio) {
    const embBioA = allEmbeddings[`bio_${userA.id}`];
    const embBioB = allEmbeddings[`bio_${userB.id}`];

    if (embBioA && embBioB) {
      const sim = cosineSimilarity(embBioA, embBioB);
      if (sim > 0.55) {
        reasons.push(
          `As bios indicam afinidade na forma de pensar e se expressar (sim ${sim.toFixed(2)})`
        );
      }
    }
  }

  // ---- interesses A -> skills B ----
  for (const interest of interestsA) {
    const embIntA = allEmbeddings[`item_${interest}`];
    if (!embIntA) continue;

    let bestSim = 0;
    let bestSkill = null;

    for (const skill of skillsB) {
      const embSkill = allEmbeddings[`item_${skill}`];
      if (!embSkill) continue;

      const sim = cosineSimilarity(embIntA, embSkill);
      if (sim > bestSim) {
        bestSim = sim;
        bestSkill = skill;
      }
    }

    if (bestSim > 0.50) {
      reasons.push(
        `Seu interesse **${interest}** se conecta com a skill de ${userB.name}: **${bestSkill}** (sim ${bestSim.toFixed(2)})`
      );
    }
  }

  // ---- interesses compartilhados ----
  for (const intA of interestsA) {
    const embIntA = allEmbeddings[`item_${intA}`];
    if (!embIntA) continue;

    let bestSim = 0;
    let match = null;

    for (const intB of interestsB) {
      const embIntB = allEmbeddings[`item_${intB}`];
      if (!embIntB) continue;

      const sim = cosineSimilarity(embIntA, embIntB);
      if (sim > bestSim) {
        bestSim = sim;
        match = intB;
      }
    }

    if (bestSim > 0.60) {
      reasons.push(
        `Vocês têm interesse semelhante: **${intA}** ~ **${match}** (sim ${bestSim.toFixed(2)})`
      );
    }
  }

  // ---- skills semelhantes ----
  for (const skillA of skillsA) {
    const embSkillA = allEmbeddings[`item_${skillA}`];
    if (!embSkillA) continue;

    let bestSim = 0;
    let match = null;

    for (const skillB of skillsB) {
      const embSkillB = allEmbeddings[`item_${skillB}`];
      if (!embSkillB) continue;

      const sim = cosineSimilarity(embSkillA, embSkillB);
      if (sim > bestSim) {
        bestSim = sim;
        match = skillB;
      }
    }

    if (bestSim > 0.60) {
      reasons.push(
        `Skills relacionadas: **${skillA}** ~ **${match}** (sim ${bestSim.toFixed(2)})`
      );
    }
  }

  return reasons;
}

// ... (imports, cosineSimilarity, penaltyForMissingFields, calculateReasons) ...

// Função auxiliar para gerar um Set de todos os textos únicos que precisam de embedding
function getUniqueTextsToEmbed(user, participants, profileToText) {
  const texts = new Set();
  const allUsers = [user, ...participants];

  allUsers.forEach((u) => {
    // 1. Perfil completo (Texto p/ o embedding principal)
    texts.add(`P::${profileToText(u)}`);

    // 2. Bio
    if (u.bio && u.bio.trim().length > 0) {
      texts.add(`B::${u.bio}`);
    }

    // 3. Itens (Skills e Interests)
    (u.skills || []).forEach((item) => texts.add(`I::${item}`));
    (u.interests || []).forEach((item) => texts.add(`I::${item}`));
  });

  return texts;
}

// Mapeamento dos textos gerados para os IDs originais (Perfil, Bio, Item)
function mapEmbeddings(results, allUsers, profileToText) {
  const allEmbeddings = {};

  results.forEach(({ textKey, emb }) => {
    // Ex: "P::User A profile text"
    const [type, text] = textKey.split("::", 2);

    if (type === "P") {
      const user = allUsers.find((u) => profileToText(u) === text);
      if (user) {
        allEmbeddings[`p_${user.id}`] = emb;
      }
    } else if (type === "B") {
      const user = allUsers.find((u) => u.bio === text);
      if (user) {
        allEmbeddings[`bio_${user.id}`] = emb;
      }
    } else if (type === "I") {
      allEmbeddings[`item_${text}`] = emb;
    }
  });

  return allEmbeddings;
}


export default function useRecommendations({ user, participants, profileToText }) {
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [embeddings, setEmbeddings] = useState({});

  const generate = useCallback(async () => {
    if (!user || participants.length === 0) return;
    setLoading(true);

    try {
      const allUsers = [user, ...participants];

      // --- 1. Geração DEDUPFICADA de todos os Embeddings ---
      const uniqueTexts = getUniqueTextsToEmbed(user, participants, profileToText);

      const embeddingPromises = Array.from(uniqueTexts).map((textKey) => {
        // textKey é formatada como "Tipo::Texto" (ex: "P::texto do perfil")
        const [, text] = textKey.split("::", 2);
        
        // Chamada única e paralela ao serviço de embedding para textos únicos
        return RecommendationService.createEmbedding(text).then((emb) => ({
          textKey,
          emb,
        }));
      });

      const embeddingResults = await Promise.all(embeddingPromises);
      
      // --- 2. Mapeamento de volta para a estrutura de dados ---
      const allEmbeddings = mapEmbeddings(embeddingResults, allUsers, profileToText);

      // --- 3. Matriz de Similaridade (Compatibilidade Original) ---
      const userIds = allUsers.map(u => u.id);
      const userProfileEmbeddings = userIds.map(id => allEmbeddings[`p_${id}`]);

      const simMatrix = [];
      for (let i = 0; i < userIds.length; i++) {
        const row = [];
        for (let j = 0; j < userIds.length; j++) {
          const sim = cosineSimilarity(userProfileEmbeddings[i], userProfileEmbeddings[j]);
          row.push(sim);
        }
        simMatrix.push(row);
      }

      // Normalização
      const flat = simMatrix.flat();
      const min = Math.min(...flat);
      const max = Math.max(...flat);

      const compatMatrix = simMatrix.map(row =>
        row.map(s => (max === min) ? 50 : ((s - min) / (max - min)) * 100)
      );

      // --- 4. Gerar Resultados Finais ---
      const userIndex = 0;

      const scored = participants.map((p, idx) => {
        const participantIndex = idx + 1;
        const sim = simMatrix[userIndex][participantIndex];
        let compatibility = compatMatrix[userIndex][participantIndex];

        const reasons = calculateReasons(user, p, allEmbeddings);

        const missingPenalty = penaltyForMissingFields(p);
        compatibility = Math.max(0, compatibility - missingPenalty);

        return {
          ...p,
          sim,
          compatibility: Number(compatibility.toFixed(2)),
          reasons,
          penalty: missingPenalty,
        };
      });

      scored.sort((a, b) => b.compatibility - a.compatibility);

      setEmbeddings(allEmbeddings);
      setResults(scored);

    } catch (error) {
      console.error("Erro no algoritmo:", error);
    } finally {
      setLoading(false);
    }
  }, [user, participants, profileToText]);

  useEffect(() => {
    generate();
  }, [generate]); // Dependência apenas na função otimizada `generate`

  return { loading, results, embeddings };
}