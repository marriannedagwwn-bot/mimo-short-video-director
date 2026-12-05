// 故事规划助手发给模型做约束解码的 Schema（MiMo response_format: json_schema）。
// 从服务端严格 Schema 派生，不另写一份；服务端严格 Schema 与语义校验仍是唯一裁决方。
// 只保留在 MiMo 上实测过的关键字，去掉 $schema / $id / pattern / maxLength。
import {
  directorPlanDraftPolishStrictSchema,
  directorPlanDraftStrictSchema,
  directorPlanTopicsStrictSchema,
  directorPlanTurnStrictSchema
} from "./contract-validator.js";

export const DIRECTOR_PLAN_TURN_MODEL_SCHEMA_NAME = "director_plan_turn";
export const DIRECTOR_PLAN_DRAFT_MODEL_SCHEMA_NAME = "director_plan_draft";
export const DIRECTOR_PLAN_DRAFT_POLISH_MODEL_SCHEMA_NAME = "director_plan_draft_polish";
export const DIRECTOR_PLAN_TOPICS_MODEL_SCHEMA_NAME = "director_plan_topics";

const ALLOWED_KEYWORDS = new Set([
  "type", "properties", "required", "additionalProperties", "items", "minItems", "maxItems",
  "enum", "minimum", "maximum", "minLength"
]);

export function directorPlanTurnModelSchema(strictSchema = directorPlanTurnStrictSchema()) {
  const schema = structuredClone(strictSchema);
  delete schema.$schema;
  delete schema.$id;
  transform(schema, "$", "故事规划对话");
  return schema;
}

export function directorPlanDraftModelSchema(strictSchema = directorPlanDraftStrictSchema()) {
  const schema = structuredClone(strictSchema);
  delete schema.$schema;
  delete schema.$id;
  transform(schema, "$", "故事规划成稿");
  return schema;
}

export function directorPlanDraftPolishModelSchema(strictSchema = directorPlanDraftPolishStrictSchema()) {
  const schema = structuredClone(strictSchema);
  delete schema.$schema;
  delete schema.$id;
  transform(schema, "$", "故事规划成稿终审");
  return schema;
}

export function directorPlanTopicsModelSchema(strictSchema = directorPlanTopicsStrictSchema()) {
  const schema = structuredClone(strictSchema);
  delete schema.$schema;
  delete schema.$id;
  transform(schema, "$", "故事规划选题");
  return schema;
}

function transform(node, path, label) {
  if (Object.hasOwn(node, "pattern")) {
    if (node.pattern !== "\\S") {
      throw new Error(`${label}模型 Schema 派生失败：${path}.pattern 不是已知的非空字符串约束：${node.pattern}`);
    }
    delete node.pattern;
    node.minLength = 1;
  }
  delete node.maxLength;
  for (const keyword of Object.keys(node)) {
    if (!ALLOWED_KEYWORDS.has(keyword)) {
      throw new Error(`${label}模型 Schema 派生失败：${path} 出现未支持的关键字 ${keyword}`);
    }
  }
  for (const [field, child] of Object.entries(node.properties || {})) {
    transform(child, `${path}.properties.${field}`, label);
  }
  if (node.items) transform(node.items, `${path}.items`, label);
}
