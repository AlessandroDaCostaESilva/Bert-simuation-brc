export default class RecommendationService {
  static ENDPOINT = "https://openrouter.ai/api/v1/embeddings";
  static MODEL = "openai/text-embedding-3-small";

  /**
   * Cria um embedding para um texto único.
   * Se falhar, retorna null (o hook fará o fallback TF-IDF automático).
   */
  static async createEmbedding(text) {
    if (!text || (Array.isArray(text) && text.length === 0)) return null;

    try {
      const res = await fetch(RecommendationService.ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        },
        body: JSON.stringify({
          model: RecommendationService.MODEL,
          input: text,
        }),
      });

      if (!res.ok) {
        const body = await res.text();
        console.warn(
          "OpenRouter embedding error:",
          res.status,
          body.substring(0, 150) + "..."
        );
        return null;
      }

      const json = await res.json();
      return json?.data?.[0]?.embedding ?? null;
    } catch (err) {
      console.error("Error creating embedding:", err);
      return null;
    }
  }
}
