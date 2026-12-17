/**
 * Network-lite -> iptables plugin.
 *
 * The module intentionally has no imports: plugin modules are shipped as one
 * ES module and may run inside a sandboxed worker.
 */

const NETWORK_METAMODEL_ID = "lazhar.network-lite/network-lite";
const TABLES = new Set(["filter", "nat", "mangle", "raw", "security"]);
const ACTIONS = new Set(["ACCEPT", "DROP", "REJECT", "LOG", "RETURN"]);
const PROTOCOLS = new Set(["all", "tcp", "udp", "icmp", "icmpv6"]);
const FLOW_ACTIONS = { ALLOW: "ACCEPT", DENY: "DROP", LOG: "LOG" };
const SAFE_CHAIN = /^[A-Za-z0-9_.-]+$/;
const SAFE_INTERFACE = /^[A-Za-z0-9_+.%\-/]+$/;
const SAFE_ADDRESS = /^[A-Za-z0-9_.:/%+-]+$/;
const SAFE_PORT = /^\d+(?::\d+)?$/;

function diagnostic(code, message, severity = "error") {
  return { code, severity, message };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function emptyModel(metamodel) {
  return { metamodelId: metamodel?.id ?? NETWORK_METAMODEL_ID, elements: [], relationships: [] };
}

function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function endpointAddress(element) {
  if (!element) return undefined;
  return text(element.properties?.address) ?? text(element.properties?.cidr) ?? text(element.name);
}

function relatedEndpoints(model, elements, ruleId, relationshipType) {
  const values = model.relationships
    .filter((relationship) => relationship.typeId === relationshipType && relationship.source === ruleId)
    .map((relationship) => endpointAddress(elements.get(relationship.target)))
    .filter(Boolean);
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function chainOptions(model, elements, rule) {
  const direct = text(rule.properties?.chain) ?? (rule.typeId === "Flow" ? "INPUT" : undefined);
  if (direct) return [{ name: direct, table: text(rule.properties?.table) }];
  return model.relationships
    .filter((relationship) => relationship.typeId === "includes" && relationship.target === rule.id)
    .map((relationship) => elements.get(relationship.source))
    .filter((element) => element?.typeId === "FirewallChain")
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((chain) => ({ name: text(chain.name), table: text(chain.properties?.table) }))
    .filter((chain) => chain.name);
}

function commandFor(rule, diagnostics) {
  const label = `rule ${rule.id}`;
  if (!TABLES.has(rule.table)) {
    diagnostics.push(diagnostic("network-iptables.invalid-table", `${label} has unsupported table "${rule.table}".`));
    return undefined;
  }
  if (!SAFE_CHAIN.test(rule.chain)) {
    diagnostics.push(
      diagnostic("network-iptables.invalid-chain", `${label} has an unsafe chain name "${rule.chain}".`)
    );
    return undefined;
  }
  if (!ACTIONS.has(rule.action)) {
    diagnostics.push(
      diagnostic("network-iptables.invalid-action", `${label} has unsupported action "${rule.action}".`)
    );
    return undefined;
  }
  if (!PROTOCOLS.has(rule.protocol)) {
    diagnostics.push(
      diagnostic("network-iptables.invalid-protocol", `${label} has unsupported protocol "${rule.protocol}".`)
    );
    return undefined;
  }

  const parts = ["iptables", "-t", rule.table, "-A", rule.chain];
  const addToken = (flag, value, pattern, kind) => {
    if (!value) return;
    if (!pattern.test(value)) {
      diagnostics.push(diagnostic(`network-iptables.invalid-${kind}`, `${label} has invalid ${kind} "${value}".`));
      return false;
    }
    parts.push(flag, value);
    return true;
  };

  if (rule.inInterface && !addToken("-i", rule.inInterface, SAFE_INTERFACE, "interface")) return undefined;
  if (rule.outInterface && !addToken("-o", rule.outInterface, SAFE_INTERFACE, "interface")) return undefined;
  if (rule.source && !addToken("-s", rule.source, SAFE_ADDRESS, "address")) return undefined;
  if (rule.destination && !addToken("-d", rule.destination, SAFE_ADDRESS, "address")) return undefined;
  if (rule.protocol !== "all") parts.push("-p", rule.protocol);

  const addPort = (flag, value) => {
    if (!value) return true;
    if (rule.protocol !== "tcp" && rule.protocol !== "udp") {
      diagnostics.push(
        diagnostic(
          "network-iptables.port-protocol",
          `${label} has a port match but protocol "${rule.protocol}" does not support it; the port match was omitted.`,
          "warning"
        )
      );
      return true;
    }
    if (!SAFE_PORT.test(value)) {
      diagnostics.push(diagnostic("network-iptables.invalid-port", `${label} has invalid port "${value}".`));
      return false;
    }
    parts.push("-m", rule.protocol, flag, value);
    return true;
  };
  if (!addPort("--sport", rule.sourcePort) || !addPort("--dport", rule.destinationPort)) return undefined;

  if (rule.comment) parts.push("-m", "comment", "--comment", shellQuote(rule.comment));
  parts.push("-j", rule.action);
  return parts.join(" ");
}

/**
 * Extract structured rules and command lines from a network-lite ModelDoc.
 * Direct properties take precedence over relationship-derived values.
 */
export function extractIptables(model, metamodel) {
  const diagnostics = [];
  if (metamodel?.id !== NETWORK_METAMODEL_ID) {
    diagnostics.push(
      diagnostic(
        "network-iptables.wrong-metamodel",
        `Expected metamodel "${NETWORK_METAMODEL_ID}", received "${metamodel?.id ?? "unknown"}".`
      )
    );
    return { rules: [], script: "# No firewall rules found.\n", diagnostics };
  }
  if (!model || !Array.isArray(model.elements) || !Array.isArray(model.relationships)) {
    diagnostics.push(
      diagnostic("network-iptables.invalid-model", "Expected a model with elements and relationships arrays.")
    );
    return { rules: [], script: "# No firewall rules found.\n", diagnostics };
  }

  const elements = new Map(model.elements.map((element) => [element.id, element]));
  const firewallRules = model.elements
    .filter((element) => element.typeId === "FirewallRule" || element.typeId === "Flow")
    .sort((a, b) => a.id.localeCompare(b.id));
  const rules = [];

  for (const firewallRule of firewallRules) {
    const properties = isRecord(firewallRule.properties) ? firewallRule.properties : {};
    const rawAction = text(properties.action);
    const action = firewallRule.typeId === "Flow" ? FLOW_ACTIONS[rawAction] : rawAction;
    if (!action || !ACTIONS.has(action)) {
      diagnostics.push(
        diagnostic(
          "network-iptables.missing-action",
          `Rule ${firewallRule.id} must have a valid action before it can be extracted.`
        )
      );
      continue;
    }

    const chains = chainOptions(model, elements, firewallRule);
    if (chains.length === 0) {
      diagnostics.push(
        diagnostic(
          "network-iptables.missing-chain",
          `Rule ${firewallRule.id} must have a chain property or an includes relationship.`
        )
      );
      continue;
    }

    const directSource = text(properties.source);
    const directDestination = text(properties.destination);
    const sources = directSource ? [directSource] : relatedEndpoints(model, elements, firewallRule.id, "matchesSource");
    const destinations = directDestination
      ? [directDestination]
      : relatedEndpoints(model, elements, firewallRule.id, "matchesDestination");
    const sourceValues = sources.length > 0 ? sources : [""];
    const destinationValues = destinations.length > 0 ? destinations : [""];
    const protocol = text(properties.protocol) ?? "all";
    let combination = 0;

    for (const chain of chains) {
      for (const source of sourceValues) {
        for (const destination of destinationValues) {
          combination += 1;
          const multiple = chains.length * sourceValues.length * destinationValues.length > 1;
          const rule = {
            id: multiple ? `${firewallRule.id}#${combination}` : firewallRule.id,
            table: text(properties.table) ?? chain.table ?? "filter",
            chain: chain.name,
            action,
            protocol,
            source: source || undefined,
            destination: destination || undefined,
            sourcePort: text(properties.sourcePort),
            destinationPort: text(properties.destinationPort),
            inInterface: text(properties.inInterface),
            outInterface: text(properties.outInterface),
            comment: text(properties.comment),
          };
          const command = commandFor(rule, diagnostics);
          if (command) rules.push({ ...rule, command });
        }
      }
    }
  }

  rules.sort((a, b) => a.command.localeCompare(b.command) || a.id.localeCompare(b.id));
  const script =
    rules.length > 0 ? rules.map((rule) => rule.command).join("\n") + "\n" : "# No firewall rules found.\n";
  return { rules, script, diagnostics };
}

function ipv4Cidr(value) {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(value ?? "");
  if (!match) return undefined;
  const octets = match[1].split(".").map(Number);
  const prefix = Number(match[2]);
  if (octets.some((octet) => octet > 255) || prefix > 32) return undefined;
  const ip = octets.reduce((result, octet) => ((result << 8) | octet) >>> 0, 0);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const toIp = (number) => [24, 16, 8, 0].map((shift) => (number >>> shift) & 255).join(".");
  return {
    address: match[1],
    network: toIp((ip & mask) >>> 0),
    mask: toIp(mask),
    wildcard: toIp(~mask >>> 0),
  };
}

function singleLine(value) {
  return text(value)?.replace(/\s+/g, " ");
}

/** Generate a deterministic Cisco IOS-like configuration from routers and routes. */
export function extractRouterConfiguration(model, metamodel) {
  const diagnostics = [];
  if (metamodel?.id !== NETWORK_METAMODEL_ID) {
    diagnostics.push(
      diagnostic(
        "network-iptables.wrong-metamodel",
        `Expected metamodel "${NETWORK_METAMODEL_ID}", received "${metamodel?.id ?? "unknown"}".`
      )
    );
    return { configuration: "", diagnostics };
  }
  if (!model || !Array.isArray(model.elements) || !Array.isArray(model.relationships)) {
    diagnostics.push(
      diagnostic("network-iptables.invalid-model", "Expected a model with elements and relationships arrays.")
    );
    return { configuration: "", diagnostics };
  }

  const elements = new Map(model.elements.map((element) => [element.id, element]));
  const routers = model.elements
    .filter((element) => element.typeId === "Router")
    .sort((a, b) => a.id.localeCompare(b.id));
  const lines = ["# Generated by Lazhar network-lite", ""];

  for (const router of routers) {
    const hostname = text(router.name);
    if (!hostname || !SAFE_CHAIN.test(hostname)) {
      diagnostics.push(diagnostic("network-iptables.invalid-router", `Router ${router.id} has an invalid hostname.`));
      continue;
    }
    lines.push(`hostname ${hostname}`, "!");

    const interfaceIds = new Set();
    const interfaces = model.relationships
      .filter((relationship) => relationship.typeId === "hasInterface" && relationship.source === router.id)
      .map((relationship) => elements.get(relationship.target))
      .filter((element) => element?.typeId === "Interface")
      .sort((a, b) => a.id.localeCompare(b.id));

    for (const interfaceElement of interfaces) {
      interfaceIds.add(interfaceElement.id);
      const interfaceName = text(interfaceElement.name);
      if (!interfaceName || !SAFE_INTERFACE.test(interfaceName)) {
        diagnostics.push(
          diagnostic("network-iptables.invalid-interface", `Router ${hostname} has an invalid interface name.`)
        );
        continue;
      }
      const address = ipv4Cidr(text(interfaceElement.properties?.address));
      if (!address) {
        diagnostics.push(
          diagnostic("network-iptables.invalid-address", `Interface ${interfaceName} needs a valid IPv4 CIDR address.`)
        );
        continue;
      }
      lines.push(`interface ${interfaceName}`);
      const description = singleLine(interfaceElement.properties?.doc);
      if (description) lines.push(` description ${description}`);
      lines.push(` ip address ${address.address} ${address.mask}`);
      const mtu = interfaceElement.properties?.mtu;
      if (mtu !== undefined) {
        if (typeof mtu !== "number" || !Number.isInteger(mtu) || mtu < 1) {
          diagnostics.push(
            diagnostic("network-iptables.invalid-mtu", `Interface ${interfaceName} has an invalid MTU.`)
          );
        } else {
          lines.push(` mtu ${mtu}`);
        }
      }
      lines.push(" no shutdown", "!");
    }

    const loopback = text(router.properties?.loopback);
    if (loopback) {
      const address = ipv4Cidr(loopback.includes("/") ? loopback : `${loopback}/32`);
      if (!address) {
        diagnostics.push(
          diagnostic("network-iptables.invalid-loopback", `Router ${hostname} has an invalid loopback address.`)
        );
      } else {
        lines.push("interface Loopback0", ` ip address ${address.address} 255.255.255.255`, " no shutdown", "!");
      }
    }

    const routes = model.relationships
      .filter(
        (relationship) =>
          relationship.typeId === "routesTo" &&
          (relationship.source === router.id || interfaceIds.has(relationship.source))
      )
      .map((relationship) => elements.get(relationship.target))
      .filter((element) => element?.typeId === "Subnet")
      .sort((a, b) => a.id.localeCompare(b.id));

    if (routes.length > 0) {
      const rawAsn = router.properties?.asn;
      const asn = rawAsn === undefined ? 1 : Number(rawAsn);
      if (!Number.isInteger(asn) || asn < 1 || asn > 65535) {
        diagnostics.push(diagnostic("network-iptables.invalid-asn", `Router ${hostname} has an invalid ASN.`));
      } else {
        lines.push(`router ospf ${asn}`);
        const seen = new Set();
        for (const subnet of routes) {
          const cidr = ipv4Cidr(text(subnet.properties?.cidr));
          if (!cidr) {
            diagnostics.push(
              diagnostic("network-iptables.invalid-cidr", `Subnet ${subnet.id} needs a valid IPv4 CIDR.`)
            );
            continue;
          }
          const key = `${cidr.network}/${cidr.wildcard}`;
          if (seen.has(key)) continue;
          seen.add(key);
          lines.push(` network ${cidr.network} ${cidr.wildcard} area 0`);
        }
        lines.push("!");
      }
    }
    lines.push("!");
  }

  lines.push("end", "");
  return { configuration: lines.join("\n"), diagnostics };
}

function normalizeImportedModel(value, metamodel) {
  const diagnostics = [];
  const candidate = isRecord(value) && isRecord(value.model) ? value.model : value;
  if (!isRecord(candidate)) {
    return {
      model: emptyModel(metamodel),
      diagnostics: [diagnostic("network-iptables.invalid-json", "Expected a ModelDoc JSON object.")],
    };
  }

  const model = emptyModel(metamodel);
  const modelMetamodelId = text(candidate.metamodelId);
  if (modelMetamodelId && modelMetamodelId !== metamodel.id) {
    diagnostics.push(
      diagnostic("network-iptables.wrong-metamodel", `Model uses "${modelMetamodelId}" instead of "${metamodel.id}".`)
    );
  } else {
    model.metamodelId = metamodel.id;
  }

  const elementTypes = new Set(metamodel.elementTypes.map((type) => type.id));
  const relationshipTypes = new Set(metamodel.relationshipTypes.map((type) => type.id));
  if (!Array.isArray(candidate.elements)) {
    diagnostics.push(diagnostic("network-iptables.invalid-elements", "Model elements must be an array."));
  } else {
    for (const [index, element] of candidate.elements.entries()) {
      if (!isRecord(element) || !text(element.id) || !text(element.typeId) || !text(element.name)) {
        diagnostics.push(
          diagnostic(
            "network-iptables.invalid-element",
            `Element at index ${index} needs string id, typeId, and name fields.`
          )
        );
        continue;
      }
      if (!elementTypes.has(element.typeId)) {
        diagnostics.push(
          diagnostic("network-iptables.unknown-type", `Element ${element.id} has unknown type "${element.typeId}".`)
        );
        continue;
      }
      if (element.properties !== undefined && !isRecord(element.properties)) {
        diagnostics.push(
          diagnostic("network-iptables.invalid-properties", `Element ${element.id} properties must be an object.`)
        );
        continue;
      }
      model.elements.push({
        id: element.id,
        typeId: element.typeId,
        name: element.name,
        properties: { ...element.properties },
      });
    }
  }

  const ids = new Set(model.elements.map((element) => element.id));
  if (!Array.isArray(candidate.relationships)) {
    diagnostics.push(diagnostic("network-iptables.invalid-relationships", "Model relationships must be an array."));
  } else {
    for (const [index, relationship] of candidate.relationships.entries()) {
      if (
        !isRecord(relationship) ||
        !text(relationship.id) ||
        !text(relationship.typeId) ||
        !text(relationship.source) ||
        !text(relationship.target)
      ) {
        diagnostics.push(
          diagnostic(
            "network-iptables.invalid-relationship",
            `Relationship at index ${index} needs string id, typeId, source, and target fields.`
          )
        );
        continue;
      }
      if (!relationshipTypes.has(relationship.typeId)) {
        diagnostics.push(
          diagnostic(
            "network-iptables.unknown-relationship-type",
            `Relationship ${relationship.id} has unknown type "${relationship.typeId}".`
          )
        );
        continue;
      }
      if (!ids.has(relationship.source) || !ids.has(relationship.target)) {
        diagnostics.push(
          diagnostic(
            "network-iptables.unknown-endpoint",
            `Relationship ${relationship.id} references a missing endpoint.`
          )
        );
        continue;
      }
      if (relationship.properties !== undefined && !isRecord(relationship.properties)) {
        diagnostics.push(
          diagnostic(
            "network-iptables.invalid-properties",
            `Relationship ${relationship.id} properties must be an object.`
          )
        );
        continue;
      }
      model.relationships.push({
        id: relationship.id,
        typeId: relationship.typeId,
        source: relationship.source,
        target: relationship.target,
        properties: { ...relationship.properties },
      });
    }
  }
  return { model, diagnostics };
}

export const importers = {
  "network-lite-json": {
    import({ file, metamodel }) {
      try {
        const data = typeof file.data === "string" ? file.data : new TextDecoder().decode(file.data);
        const parsed = JSON.parse(data);
        return normalizeImportedModel(parsed, metamodel);
      } catch (error) {
        return {
          model: emptyModel(metamodel),
          diagnostics: [
            diagnostic(
              "network-iptables.invalid-json",
              `Could not read network-lite JSON: ${error instanceof Error ? error.message : String(error)}`
            ),
          ],
        };
      }
    },
  },
};

export const exporters = {
  iptables: {
    export({ model, metamodel }) {
      const result = extractIptables(model, metamodel);
      if (result.diagnostics.some((item) => item.severity === "error")) {
        return { files: [], diagnostics: result.diagnostics };
      }
      return {
        files: [{ name: "iptables.rules", mediaType: "text/plain", data: result.script }],
        diagnostics: result.diagnostics,
      };
    },
  },
  "router-config": {
    export({ model, metamodel }) {
      const result = extractRouterConfiguration(model, metamodel);
      if (result.diagnostics.some((item) => item.severity === "error")) {
        return { files: [], diagnostics: result.diagnostics };
      }
      return {
        files: [{ name: "router.conf", mediaType: "text/plain", data: result.configuration }],
        diagnostics: result.diagnostics,
      };
    },
  },
};

export const steps = {
  "extract-iptables": {
    run(inputs) {
      const result = extractIptables(inputs.model, inputs.metamodel);
      const errors = result.diagnostics.filter((item) => item.severity === "error");
      if (errors.length > 0) throw new Error(errors.map((item) => item.message).join(" "));
      return result;
    },
  },
  "extract-router-config": {
    run(inputs) {
      const result = extractRouterConfiguration(inputs.model, inputs.metamodel);
      const errors = result.diagnostics.filter((item) => item.severity === "error");
      if (errors.length > 0) throw new Error(errors.map((item) => item.message).join(" "));
      return result;
    },
  },
};
