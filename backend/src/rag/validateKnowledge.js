import { loadKnowledgeCorpus, prepareKnowledgeIngestion } from './knowledgeCorpus.js';

try {
  const { sources, report } = await loadKnowledgeCorpus();
  for (const [file, records] of Object.entries(sources)) console.log(`${file}: ${records.length} records`);
  console.log(`PASS: ${report.count} records; ${report.uniqueIds} unique IDs`);
  for (const warning of report.warnings) console.log(`REVIEW: ${warning}`);
  if (process.argv.includes('--manifest')) console.log(JSON.stringify((await prepareKnowledgeIngestion()).map(item => item.id).sort(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
