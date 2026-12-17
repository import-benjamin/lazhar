# Network-lite → iptables

This plugin consumes a `ModelDoc` using the `lazhar.network-lite/network-lite` metamodel and extracts deterministic iptables commands.

## Contributions

- `importers/network-lite-json`: imports a network-lite `ModelDoc` JSON file.
- `exporters/iptables`: returns an `iptables.rules` text file from firewall rules and flow-matrix entries.
- `exporters/router-config`: returns a `router.conf` text file with router interfaces and OSPF routes.
- `steps/extract-iptables`: returns structured `rules`, a newline-separated `script`, and `diagnostics`.
- `steps/extract-router-config`: returns a Cisco IOS-like `configuration` and `diagnostics`.
- `workflows/iptables.json` and `workflows/router-config.json`: validate the model before running extraction.

## Rule mapping

A `FirewallRule` maps to one command per chain/source/destination combination. The `table`, `chain`, `action`, `protocol`, interface, port, and comment properties map directly to iptables arguments. If `chain`, `source`, or `destination` is omitted, the plugin resolves it from `includes`, `matchesSource`, or `matchesDestination` relationships. Endpoint addresses come from `address`, `cidr`, or the element name.

Commands use the form:

```sh
iptables -t filter -A INPUT -d 192.168.1.0/24 -p tcp -m tcp --dport 443 -j ACCEPT
```

Port matches require `tcp` or `udp`; incompatible port matches are omitted with a warning. Invalid rules produce diagnostics instead of unsafe commands.

## Flow matrices

A `Flow` uses the same source, destination, protocol, port, interface, and comment properties as a firewall rule. Its `action` is `ALLOW`, `DENY`, or `LOG`, which map to `ACCEPT`, `DROP`, and `LOG`. Connect a `FlowMatrix` to flows with `includes`, and use `matchesSource` and `matchesDestination` relationships to identify endpoints or zones. The iptables exporter includes these flows alongside explicit `FirewallRule` elements.

## Router configuration

Connect a `Router` to its interfaces with `hasInterface`, and connect an interface or router to a `Subnet` with `routesTo`. Interface `address` values must be IPv4 CIDR addresses; `mtu`, router `asn`, and router `loopback` are optional. The router exporter generates interface addresses, netmasks, MTU, loopback, and OSPF network statements. For example:

```text
hostname R1
interface GigabitEthernet0/0
 ip address 192.168.1.1 255.255.255.0
 mtu 1500
 no shutdown
router ospf 65000
 network 192.168.1.0 0.0.0.255 area 0
```

The editor exposes both outputs under **Export** when a network-lite model is active.
