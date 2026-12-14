import type { ModelParameter, PublicModel } from "@weftcanvas/contracts";

// The two version lists overlap (e.g. MJ 7 and Niji 7). They are one choice
// to a creator but two different, mutually exclusive fields on the wire.
// Only the control uses display strings; drafts, URLs and quotes stay native.
function versionPair(model: PublicModel) {
  if (model.modality !== "image") return null;
  const field = (name: string, alternate: string) =>
    model.parameters.find(
      (p) =>
        p.name === name &&
        p.type === "string" &&
        !p.required &&
        p.fixed === undefined &&
        p.mutuallyExclusiveWith.includes(alternate) &&
        p.options?.length &&
        p.options.every((v) => typeof v === "string"),
    );
  const mj = field("version", "niji_version");
  const niji = mj && field("niji_version", "version");
  return mj && niji ? { mj, niji } : null;
}

function choices(parameter: ModelParameter, prefix: string) {
  return [...(parameter.options ?? [])]
    .sort((a, b) => String(b).localeCompare(String(a), "en", { numeric: true }))
    .map((version) => `${prefix} ${version}`);
}

export function imageVersionControls(model: PublicModel) {
  const pair = versionPair(model);
  if (!pair) return model.parameters;
  const { mj, niji } = pair;
  const picker: ModelParameter = {
    ...mj,
    label: "模型版本",
    description: "MJ 适合多种画风，Niji 偏向动漫与插画。选择其中一个版本即可。",
    required: true,
    default: mj.default !== undefined ? `MJ ${mj.default}` : undefined,
    options: [...choices(mj, "MJ"), ...choices(niji, "Niji")],
  };
  return model.parameters.filter((p) => p !== niji).map((p) => (p === mj ? picker : p));
}

export function controlValue(parameter: ModelParameter, values: Record<string, unknown>) {
  const value = values[parameter.name];
  if (parameter.name === "version" && parameter.mutuallyExclusiveWith.includes("niji_version")) {
    const display =
      values.niji_version !== undefined ? `Niji ${values.niji_version}` : `MJ ${value}`;
    if (parameter.options?.includes(display)) return display;
  }
  return value;
}

export function resolveVersionChoice(model: PublicModel, name: string, value: unknown) {
  if (name === "version" && typeof value === "string") {
    const pair = versionPair(model);
    if (pair) {
      for (const [prefix, field] of [
        ["MJ ", pair.mj],
        ["Niji ", pair.niji],
      ] as const) {
        const raw = value.slice(prefix.length);
        if (value.startsWith(prefix) && field.options?.includes(raw))
          return { name: field.name, value: raw };
      }
    }
  }
  return { name, value };
}

// A handoff can arrive before the catalog. Never merge an old edition into
// an explicit new one; keep two explicit fields for normal conflict checks.
export function mergeDraftParameters(
  saved: Record<string, unknown> | undefined,
  incoming: Record<string, unknown>,
) {
  const result = { ...saved, ...incoming };
  if (incoming.version !== undefined && incoming.niji_version === undefined)
    delete result.niji_version;
  if (incoming.niji_version !== undefined && incoming.version === undefined) delete result.version;
  return result;
}
