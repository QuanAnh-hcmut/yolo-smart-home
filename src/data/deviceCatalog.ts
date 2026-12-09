// Products that can be added from "Thêm thiết bị". Three categories only.

export type CatalogKind = "light" | "fan" | "ac";

export type CatalogCategory = {
  kind: CatalogKind;
  label: string;                                   // short name on the type buttons
  title: string;                                   // full category name
  deviceType: "Light" | "Air purifier" | "Climate"; // device type the app already understands
  icon: "bulb" | "air" | "thermometer";
};

export type CatalogProduct = {
  id: string;
  kind: CatalogKind;
  name: string;
  brand: string;
  model: string;
  power?: string; // not listed for fans
};

export const CATEGORIES: CatalogCategory[] = [
  { kind: "light", label: "Đèn", title: "Đèn LED Wi-Fi trong nhà", deviceType: "Light", icon: "bulb" },
  { kind: "fan", label: "Quạt", title: "Quạt cây Wi-Fi", deviceType: "Air purifier", icon: "air" },
  { kind: "ac", label: "Điều hòa", title: "Điều hòa Wi-Fi treo tường", deviceType: "Climate", icon: "thermometer" },
];

export const PRODUCTS: CatalogProduct[] = [
  // 1. Đèn LED Wi-Fi trong nhà (6 sản phẩm)
  { id: "light-1", kind: "light", name: "LED Bulb A60 RGB Wi-Fi", brand: "Rạng Đông", model: "A60.RGB.WF/9W", power: "9W" },
  { id: "light-2", kind: "light", name: "WiZ A60 Color E27", brand: "Philips WiZ", model: "A60 E27 Color", power: "8,5W" },
  { id: "light-3", kind: "light", name: "WiZ Tunable White & Color", brand: "Philips WiZ", model: "A60 Color 9W", power: "9W" },
  { id: "light-4", kind: "light", name: "Smart Bulb L530E", brand: "TP-Link Tapo", model: "L530E", power: "8,7W" },
  { id: "light-5", kind: "light", name: "Smart Bulb L510E", brand: "TP-Link Tapo", model: "L510E", power: "8,7W" },
  { id: "light-6", kind: "light", name: "Yeelight Smart LED Bulb W3", brand: "Yeelight", model: "YLDP005", power: "8W" },

  // 2. Quạt cây Wi-Fi (5 sản phẩm)
  { id: "fan-1", kind: "fan", name: "Mi Smart Standing Fan 2 Lite", brand: "Xiaomi", model: "JLLDS01XY" },
  { id: "fan-2", kind: "fan", name: "Mi Smart Standing Fan 2", brand: "Xiaomi", model: "BPLDS02DM" },
  { id: "fan-3", kind: "fan", name: "Smart Standing Fan Pro Slim EU", brand: "Xiaomi", model: "BPLDS03DM" },
  { id: "fan-4", kind: "fan", name: "Smartmi Standing Fan Gen 3", brand: "Smartmi", model: "ZLBPLDS05ZM" },
  { id: "fan-5", kind: "fan", name: "Smartmi Standing Fan Gen 3 Pro", brand: "Smartmi", model: "ZLBPKQXHS02ZM" },

  // 3. Điều hòa Wi-Fi treo tường (5 sản phẩm)
  { id: "ac-1", kind: "ac", name: "DUALCOOL AI Air", brand: "LG", model: "IPC09M1", power: "1 HP" },
  { id: "ac-2", kind: "ac", name: "DUALCOOL AI Air", brand: "LG", model: "IPC12M1", power: "1,5 HP" },
  { id: "ac-3", kind: "ac", name: "DUALCOOL AI Air", brand: "LG", model: "IDC12M1", power: "1,5 HP" },
  { id: "ac-4", kind: "ac", name: "DUALCOOL AI Air 2 chiều", brand: "LG", model: "IDH12M1", power: "1,5 HP" },
  { id: "ac-5", kind: "ac", name: "DUALCOOL Inverter", brand: "LG", model: "V18API1", power: "2 HP" },
];

// Lower case, no accents, punctuation as spaces: "Rạng Đông" -> "rang dong", "8,5W" -> "8 5w".
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Every word typed must appear somewhere in the product's name, brand, model or power.
export function searchProducts(kind: CatalogKind, query: string): CatalogProduct[] {
  const words = normalize(query).split(" ").filter(Boolean);
  return PRODUCTS.filter((p) => {
    if (p.kind !== kind) return false;
    const haystack = normalize(`${p.name} ${p.brand} ${p.model} ${p.power ?? ""}`);
    return words.every((w) => haystack.includes(w));
  });
}