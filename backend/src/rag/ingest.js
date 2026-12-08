import { fileURLToPath } from 'node:url';
import { prepareKnowledgeIngestion } from './knowledgeCorpus.js';

export async function runIngestion({ dataDir, loadServices = async () => ({
  ...(await import('../db/connection.js')),
  ...(await import('../services/embeddingService.js'))
}) } = {}) {
  console.log('============================================================');
  console.log('BRAG RAG 2.0: BATCH KNOWLEDGE BASE INGESTION PIPELINE');
  console.log('============================================================\n');

  const allItems = await prepareKnowledgeIngestion(dataDir);
  const { query, generateEmbedding } = await loadServices();

  console.log(`\n[Ingestion] Total normalized chunks to ingest: ${allItems.length}`);
  console.log('[Ingestion] Generating 768-d vector embeddings and upserting into Neon PostgreSQL...');

  let successCount = 0;
  let errorCount = 0;

  for (let i = 0; i < allItems.length; i++) {
    const item = allItems[i];
    try {
      const embedding = await generateEmbedding(item.text);
      const vectorString = `[${embedding.join(',')}]`;

      await query(
        `INSERT INTO knowledge_chunks (id, chunk_text, embedding, category, source, metadata, created_at)
         VALUES ($1, $2, $3::vector, $4, $5, $6, NOW())
         ON CONFLICT (id) DO UPDATE SET
           chunk_text = EXCLUDED.chunk_text,
           embedding = EXCLUDED.embedding,
           category = EXCLUDED.category,
           source = EXCLUDED.source,
           metadata = EXCLUDED.metadata,
           created_at = NOW()`,
        [item.id, item.text, vectorString, item.category, item.source, JSON.stringify(item.metadata)]
      );

      successCount++;
      process.stdout.write(`\r[Ingestion] Progress: ${successCount}/${allItems.length} chunks embedded & stored`);
      // Throttling to stay well within Gemini embedding rate limits
      await new Promise(r => setTimeout(r, 80));
    } catch (err) {
      errorCount++;
      console.error(`\n[Ingestion] Failed chunk ${item.id}: ${err.message}`);
    }
  }

  console.log(`\n\n[Ingestion] Completed. Successfully ingested: ${successCount}, Errors: ${errorCount}`);
  
  // Verify database count
  const countRes = await query('SELECT count(*)::int as total FROM knowledge_chunks');
  console.log(`[Ingestion] Total rows in knowledge_chunks table: ${countRes.rows[0]?.total}`);

  return { total: allItems.length, ingested: successCount, errors: errorCount };
}

// Execute if run directly from CLI
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runIngestion()
    .then(() => {
      console.log('\n[Ingestion] Done.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('\n[Ingestion] Fatal error:', err);
      process.exit(1);
    });
}
