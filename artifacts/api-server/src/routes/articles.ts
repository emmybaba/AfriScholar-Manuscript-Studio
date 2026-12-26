import { Router, type IRouter } from "express";
import { GenerateArticleBody, GenerateArticleResponse } from "@workspace/api-zod";
import { openai } from "@workspace/integrations-openai-ai-server";

const router: IRouter = Router();

router.post("/articles/generate", async (req, res): Promise<void> => {
  const parsed = GenerateArticleBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const {
    sourceTitle,
    sourceText,
    targetPages,
    journalStyle,
    discipline,
    journalName,
    additionalInstructions,
  } = parsed.data;

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-6.1-sol",
      max_completion_tokens: 8192,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are an academic editor helping researchers adapt their own thesis or dissertation into a journal article draft. Preserve the source's meaning, methods, results, limitations, and citation strings. Never invent data, findings, references, quotations, or claims. If the source lacks a detail needed by the article, omit it or mark it clearly in editorialNotes. Return a JSON object with exactly these fields: title (string), abstract (string), keywords (string array), manuscript (string with readable section headings and paragraphs), wordCount (integer), estimatedPages (integer), editorialNotes (string array). The manuscript should not repeat the abstract or keywords. Count words across title, abstract, keywords, and manuscript. Estimate pages at about 250 words per page, with a minimum of one page.",
        },
        {
          role: "user",
          content: [
            `Source title: ${sourceTitle}`,
            `Discipline: ${discipline}`,
            `Target journal: ${journalName || "Not specified"}`,
            `Article structure: ${journalStyle}`,
            `Target length: approximately ${targetPages} pages, about ${targetPages * 250} words total.`,
            `Additional instructions: ${additionalInstructions || "None"}`,
            "",
            "Convert the following source into a concise journal article draft. Prioritize the central research question, contribution, methods, findings, and implications. Keep references/citation markers exactly as present in the source; do not create a bibliography from memory.",
            "",
            "<source>",
            sourceText,
            "</source>",
          ].join("\n"),
        },
      ],
    });

    const content = completion.choices[0]?.message.content;
    if (!content) {
      req.log.error("Article generation returned an empty response");
      res.status(502).json({ error: "The article service returned an empty draft. Please try again." });
      return;
    }

    const parsedDraft = JSON.parse(content) as Record<string, unknown>;
    const wordCount = [
      parsedDraft.title,
      parsedDraft.abstract,
      Array.isArray(parsedDraft.keywords) ? parsedDraft.keywords.join(" ") : "",
      parsedDraft.manuscript,
    ]
      .filter((part): part is string => typeof part === "string")
      .join(" ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;

    const draft = GenerateArticleResponse.parse({
      ...parsedDraft,
      wordCount,
      estimatedPages: Math.max(1, Math.ceil(wordCount / 250)),
    });

    res.json(draft);
  } catch (error) {
    req.log.error({ err: error }, "Article generation failed");
    res.status(502).json({
      error: "The article could not be generated right now. Please try again in a moment.",
    });
  }
});

export default router;
