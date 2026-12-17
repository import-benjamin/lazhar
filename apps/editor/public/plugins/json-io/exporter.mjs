/**
 * JSON model exporter — workflow step module.
 * Exports `model` or `metamodel` input port to a .json file.
 */
export const exporters = {
  "json-model": {
    export(input) {
      const doc = input.model;
      const json = JSON.stringify({ kind: "lazhar-model", model: doc, views: input.views ?? [] }, null, 2);
      return {
        files: [{ name: "model.json", mediaType: "application/json", data: json }],
      };
    },
  },
  "json-metamodel": {
    export(input) {
      const json = JSON.stringify({ kind: "lazhar-metamodel", metamodel: input.metamodel }, null, 2);
      return {
        files: [{ name: "metamodel.json", mediaType: "application/json", data: json }],
      };
    },
  },
};

export const steps = {
  "json-parse": {
    run(inputs) {
      return { value: JSON.parse(String(inputs.raw)) };
    },
  },
  "json-stringify": {
    run(inputs) {
      return { raw: JSON.stringify(inputs.value, null, 2) };
    },
  },
  "model-to-json": {
    run(inputs) {
      return { json: inputs.model };
    },
  },
  "json-to-model": {
    run(inputs) {
      const v = inputs.json;
      if (!v || typeof v !== "object" || !Array.isArray(v.elements) || !Array.isArray(v.relationships)) {
        throw new Error("json-to-model: value is not a model document (missing elements/relationships)");
      }
      return { model: v };
    },
  },
};
