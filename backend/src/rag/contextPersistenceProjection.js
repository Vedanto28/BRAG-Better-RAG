// Pure records for an explicitly injected persistence sink. No DB import or write.
// Production recordChatInteraction currently drops citation/span metadata and must
// be reviewed before experimental activation; this projection is not wired to it.
export function projectContextEvidence(assembly) {
  return assembly.selectedContextUnits.map(unit=>({
    source:unit.evidenceType,content:unit.text,
    metadata:{citation:unit.label,evidenceType:unit.evidenceType,provenance:structuredClone(assembly.citationMap[unit.label]),
      corpusIdentity:assembly.corpusIdentity,retrievalStatus:assembly.retrievalStatus,contextStatus:assembly.contextStatus,
      curated:unit.evidenceType.startsWith('curated_'),isObservedRepositoryEvidence:unit.evidenceType==='repository_evidence',semanticClaimSupportVerified:false}
  }));
}
