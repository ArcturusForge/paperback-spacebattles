import * as cheerio from "cheerio";

import { getCachedPage } from "../network";
import { absoluteUrl, cleanText } from "../site";
import type { Forum } from "./models";

export interface FilterOption {
  value: string;
  title: string;
}

export interface FilterControl {
  name: string;
  label: string;
  type: "text" | "tags" | "single" | "multiple" | "toggle";
  options: FilterOption[];
  /** What the site has filled in already */
  values: string[];
}

export interface FilterForm {
  /** Where the site's own form is sent. Missing when the form couldn't be read. */
  action?: string;
  hidden: [string, string][];
  controls: FilterControl[];
  sorts: FilterOption[];
}

export const AUTHOR = "starter";

const isTags = (control: FilterControl): boolean => /^tags/i.test(control.label);

export const findTags = (form: FilterForm): FilterControl | undefined => form.controls.find(isTags);

const text = (name: string, label: string, type: "text" | "tags" = "text"): FilterControl => ({
  name,
  label,
  type,
  options: [],
  values: [],
});

// What all of the forums have, for when their filter page can't be opened
const BASIC_FILTERS: FilterForm = {
  hidden: [],
  controls: [
    text(AUTHOR, "Started by"),
    text("tags", "Tags", "tags"),
    text("excludeTags", "Excluded tags", "tags"),
    text("min_word_count", "Minimum word count"),
    text("max_word_count", "Maximum word count"),
  ],
  sorts: [
    { value: "last_threadmark", title: "Last threadmark" },
    { value: "last_post_date", title: "Last message" },
    { value: "post_date", title: "First message" },
    { value: "reply_count", title: "Replies" },
    { value: "view_count", title: "Views" },
    { value: "watchers", title: "Watchers" },
  ],
};

// Every forum has a page with its filters. Reading it gives exactly the filters, prefixes and sort
// orders of that forum, also after the site changes them.
export async function getFilterForm(forum: Forum): Promise<FilterForm> {
  try {
    const form = parseFilterForm(await getCachedPage(absoluteUrl(`${forum.path}filters`)), "order");
    return form && form.controls.length > 0 ? form : BASIC_FILTERS;
  } catch {
    return BASIC_FILTERS;
  }
}

/** Reads the form that has a field with the given name. */
export function parseFilterForm(body: string, field: string): FilterForm | undefined {
  const $ = cheerio.load(body);
  const form = $("form")
    .filter((_, element) => $(element).find(`[name="${field}"]`).length > 0)
    .first();
  const action = form.attr("action");
  if (!action) return undefined;

  const hidden: [string, string][] = [];
  const controls = new Map<string, FilterControl>();
  let sorts: FilterOption[] = [];

  for (const element of form.find("input[name], select[name]").toArray()) {
    const input = $(element);
    const name = input.attr("name") ?? "";
    const kind = input.is("select") ? "select" : (input.attr("type") ?? "text").toLowerCase();
    const value = input.attr("value") ?? "";

    if (kind === "hidden") {
      hidden.push([name, value]);
      continue;
    }
    if (["submit", "button", "reset", "image", "file", "password"].includes(kind)) continue;

    const row = input.closest(".menu-row, .formRow, .block-row");
    const id = input.attr("id");
    // The text of a row that isn't part of one of its fields
    const heading = row.clone();
    heading.find("input, select, button, script, .iconic, .inputChoices, .inputGroup").remove();
    const rowLabel =
      cleanText(heading.find("dt, .formRow-label").first().text()) ||
      cleanText(heading.find("label").first().text()) ||
      cleanText(heading.text());

    if (kind === "radio" || kind === "checkbox") {
      const title = cleanText(input.closest("label").text()) || value;
      const checked = input.attr("checked") !== undefined;
      const control = controls.get(name);
      if (control) {
        control.options.push({ value, title });
        if (kind === "checkbox") control.type = "multiple";
        if (checked) control.values.push(value);
      } else {
        controls.set(name, {
          name,
          // A name such as "status[]" means there can be more boxes
          label: kind === "checkbox" && !name.endsWith("[]") ? title : rowLabel || title,
          type: kind === "radio" ? "single" : name.endsWith("[]") ? "multiple" : "toggle",
          options: [{ value: value || "1", title }],
          values: checked ? [value || "1"] : [],
        });
      }
      // A single box is named after itself, and a group of them after its row
      const updated = controls.get(name);
      if (updated?.type === "multiple" && updated.options.length > 1) updated.label = rowLabel;
      continue;
    }

    const label =
      cleanText(input.attr("placeholder") ?? "").replace(/^(any|optional)\W*$/i, "") ||
      cleanText(input.attr("aria-label") ?? "") ||
      (id ? cleanText(form.find(`label[for="${id}"]`).first().text()) : "") ||
      rowLabel ||
      name;

    if (kind === "select") {
      const options = input
        .find("option")
        .toArray()
        .map((option) => ({
          value: $(option).attr("value") ?? cleanText($(option).text()),
          title: cleanText($(option).text()) || "Any",
        }));
      const selected = input
        .find("option[selected]")
        .toArray()
        .map((option) => $(option).attr("value") ?? "");

      if (name === "order") {
        sorts = options;
        continue;
      }
      const multiple = input.attr("multiple") !== undefined;
      const isTagField = /\btags?\b/i.test(label);
      // An empty list is filled in by a script while typing, which only the tags do
      if (options.length === 0 && !isTagField) continue;
      controls.set(name, {
        name,
        label,
        type: isTagField ? "tags" : multiple ? "multiple" : "single",
        options: isTagField ? [] : options,
        values: selected.length > 0 || multiple ? selected : options.slice(0, 1).map((o) => o.value),
      });
      continue;
    }

    controls.set(name, {
      name,
      label,
      type: /\btags?\b/i.test(label) ? "tags" : "text",
      options: [],
      values: value ? [value] : [],
    });
  }

  const list = [...controls.values()].map((control) => ({
    ...control,
    label: control.label.replace(/\s*:$/, "") || control.name,
  }));
  // Two fields of one row, such as a minimum and a maximum
  for (const control of list) {
    if (list.filter(({ label }) => label === control.label).length < 2) continue;
    const part = /min|lower/i.test(control.name) ? "minimum" : /max|upper/i.test(control.name) ? "maximum" : "";
    if (part) control.label = `${control.label} (${part})`;
  }

  return { action: absoluteUrl(action), hidden, controls: list, sorts };
}

const splitTags = (tags: string): string[] =>
  tags
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);

/** The fields of the site's form, with the user's choices in place of what it had filled in. */
export function fillForm(
  form: FilterForm,
  chosen: Record<string, string[]>,
  sort: string,
): [string, string][] {
  const fields: [string, string][] = [...form.hidden];
  if (!fields.some(([name]) => name === "apply")) fields.push(["apply", "1"]);
  fields.push(["order", sort]);

  for (const { name, type, values } of form.controls) {
    const used = chosen[name] ?? values;
    if (type === "tags" && !name.endsWith("[]")) {
      fields.push([name, splitTags(used.join(",")).join(", ")]);
    } else if (type === "tags") {
      for (const tag of splitTags(used.join(","))) fields.push([name, tag]);
    } else if (type === "multiple") {
      const field = name.endsWith("[]") ? name : `${name}[]`;
      for (const value of used) fields.push([field, value]);
    } else if (type === "toggle") {
      if (used.length > 0) fields.push([name, used[0] ?? "1"]);
    } else {
      fields.push([name, used[0] ?? ""]);
    }
  }
  return fields;
}

/** The address of a list with these filters, for the ones that are known to work in an address. */
export function filterQuery(
  form: FilterForm,
  chosen: Record<string, string[]>,
  sort: string,
): [string, string][] {
  const fields: [string, string][] = [
    ["order", sort],
    ["direction", "desc"],
  ];
  for (const { name, type } of form.controls) {
    const used = chosen[name];
    if (!used?.[0]) continue;
    if (type === "tags") {
      splitTags(used.join(",")).forEach((tag, i) =>
        fields.push([`${name.replace(/\[\]$/, "")}[${i}]`, tag]),
      );
    } else {
      fields.push([name, used[0]]);
    }
  }
  return fields;
}

const normalize = (label: string): string => label.toLowerCase().replace(/[^a-z]+/g, " ").trim();

/** Carries filters over to the site search, for the ones that it has under the same name. */
export function toSearchFields(
  form: FilterForm,
  chosen: Record<string, string[]>,
  search: FilterForm | undefined,
): [string, string][] {
  const fields: [string, string][] = [];
  for (const control of form.controls) {
    const used = chosen[control.name]?.filter((value) => value.trim().length > 0) ?? [];
    if (used.length === 0) continue;

    if (control.name === AUTHOR) {
      fields.push(["c[users]", used[0] ?? ""]);
      continue;
    }
    if (isTags(control)) {
      fields.push(["c[tags]", splitTags(used.join(",")).join(", ")]);
      continue;
    }

    const match = search?.controls.find(({ label }) => normalize(label) === normalize(control.label));
    if (!match) continue;
    if (match.options.length === 0 || match.type === "toggle") {
      for (const value of used) fields.push([match.name, value]);
      continue;
    }
    // Both forms can use other values for the same option
    for (const value of used) {
      const title = control.options.find((option) => option.value === value)?.title;
      const option = match.options.find((other) => other.title === title);
      if (option?.value) fields.push([match.name, option.value]);
    }
  }
  return fields;
}
