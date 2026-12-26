// Lightweight JSON-Schema validator for progressive-discovery action inputs.
// Runs before executor or lane dispatch so bad arguments fail fast with named fields.

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

function matchesType(val, type) {
  if (type === "object") return isPlainObject(val);
  if (type === "array") return Array.isArray(val);
  if (type === "string") return typeof val === "string";
  if (type === "boolean") return typeof val === "boolean";
  if (type === "number") return typeof val === "number" && Number.isFinite(val);
  if (type === "integer") return typeof val === "number" && Number.isInteger(val);
  if (type === "null") return val === null;
  return true;
}

function check(val, schema, path, errors) {
  if (!schema || typeof schema !== "object") return;
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(val, t))) {
      errors.push(`${path}: expected ${types.join(" or ")}`);
      return;
    }
  }
  if (schema.enum && !schema.enum.includes(val)) {
    errors.push(`${path}: must be one of ${schema.enum.join(", ")}`);
    return;
  }
  if (typeof val === "string") {
    if (schema.minLength != null && val.length < schema.minLength) errors.push(`${path}: must not be empty`);
    if (schema.maxLength != null && val.length > schema.maxLength) errors.push(`${path}: exceeds max length ${schema.maxLength}`);
  }
  if (typeof val === "number") {
    if (schema.minimum != null && val < schema.minimum) errors.push(`${path}: must be >= ${schema.minimum}`);
    if (schema.maximum != null && val > schema.maximum) errors.push(`${path}: must be <= ${schema.maximum}`);
  }
  if (Array.isArray(val)) {
    if (schema.minItems != null && val.length < schema.minItems) errors.push(`${path}: needs at least ${schema.minItems} item(s)`);
    if (schema.maxItems != null && val.length > schema.maxItems) errors.push(`${path}: allows at most ${schema.maxItems} item(s)`);
    if (schema.items) val.forEach((item, i) => check(item, schema.items, `${path}[${i}]`, errors));
  }
  if (isPlainObject(val)) {
    for (const key of schema.required ?? []) {
      if (!(key in val) || val[key] === undefined) errors.push(`${path}.${key}: required`);
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(val)) {
        if (!(key in schema.properties)) errors.push(`${path}.${key}: unknown property`);
      }
    }
    if (schema.properties) {
      for (const [key, prop] of Object.entries(schema.properties)) {
        if (key in val && val[key] !== undefined) check(val[key], prop, `${path}.${key}`, errors);
      }
    }
  }
}

export function validateInput(value, schema) {
  const errors = [];
  check(value, schema, "input", errors);
  return errors;
}
