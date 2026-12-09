// Pure records for an explicitly injected persistence sink. No DB import or write.
// The explicitly selected V2 persistence path stores these records transactionally
// using existing evidence.metadata JSONB; historical writes retain their shape.
export function projectContextEvidence(assembly) {
  return assembly.selectedContextUnits.map(unit=>({
    source:unit.evidenceType,content:unit.text,
    metadata:{citation:unit.label,evidenceType:unit.evidenceType,provenance:structuredClone(assembly.citationMap[unit.label]),
      corpusIdentity:assembly.corpusIdentity,retrievalStatus:assembly.retrievalStatus,contextStatus:assembly.contextStatus,
      curated:unit.evidenceType.startsWith('curated_'),isObservedRepositoryEvidence:unit.evidenceType==='repository_evidence',semanticClaimSupportVerified:false}
  }));
}
