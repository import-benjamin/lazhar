import { MetamodelDocSchema, type MetamodelDoc } from "./document";

/**
 * Small metamodel exercising every kernel feature:
 * categories, abstract types, multi-level specialization
 * (Part -> Block -> NamedElement), plain and symmetric
 * relationships, typed properties, cardinality.
 */
export function testMetamodelDoc(): MetamodelDoc {
  return MetamodelDocSchema.parse({
    id: "test.mm",
    name: "Test Metamodel",
    version: "1.0.0",
    categories: [
      { id: "structure", name: "Structure" },
      { id: "requirements", name: "Requirements" },
    ],
    elementTypes: [
      {
        id: "NamedElement", name: "Named Element", categoryId: "structure", abstract: true,
        properties: [
          { id: "doc", name: "doc", type: { kind: "string" } },
        ],
      },
      { id: "Block", name: "Block", categoryId: "structure" },
      {
        id: "Part", name: "Part", categoryId: "structure",
        properties: [
          { id: "label", name: "label", type: { kind: "string", minLength: 2 } },
          { id: "count", name: "count", type: { kind: "number", integer: true, min: 0 } },
          { id: "kind", name: "kind", type: { kind: "enum", values: ["a", "b"] } },
          { id: "spec", name: "spec", type: { kind: "ref", targetTypeId: "Requirement" } },
        ],
      },
      {
        id: "Requirement", name: "Requirement", categoryId: "requirements",
        properties: [
          { id: "text", name: "text", type: { kind: "string" }, required: true },
          { id: "verified", name: "verified", type: { kind: "boolean" }, default: false },
        ],
      },
    ],
    relationshipTypes: [
      { id: "association", name: "Association", category: "structural" },
      { id: "satisfies", name: "Satisfies", category: "dependency" },
      { id: "related", name: "Related", category: "other", symmetric: true },
    ],
    specializations: [
      { childTypeId: "Block", parentTypeId: "NamedElement" },
      { childTypeId: "Part", parentTypeId: "Block" },
    ],
    tripleRules: [
      // rules on the abstract ancestor expand to all descendants
      { sourceTypeId: "NamedElement", relationshipTypeId: "association", targetTypeId: "NamedElement" },
      { sourceTypeId: "NamedElement", relationshipTypeId: "related", targetTypeId: "NamedElement",
        cardinality: { source: { min: 0, max: 5 }, target: { min: 0, max: 5 } } },
      { sourceTypeId: "Requirement", relationshipTypeId: "satisfies", targetTypeId: "Block" },
    ],
  });
}
