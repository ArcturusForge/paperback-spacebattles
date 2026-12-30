import {
  AdvancedSearchForm,
  closureSelector,
  Form,
  InputRow,
  Section,
  SelectRow,
  ToggleRow,
  TriStateSelectRow,
  type FormSectionElement,
} from "@paperback/types";

import { decodeId } from "../shared/site";
import {
  GENRES,
  STATUSES,
  STORY_TYPES,
  TAGS,
  WARNINGS,
  type Choices,
  type SearchMetadata,
} from "./models";

const getToggle = (id: string): boolean => (Application.getState(id) as boolean | undefined) ?? true;

export const getShowNotes = (): boolean => getToggle("showNotes");
export const getShowSpoilers = (): boolean => getToggle("showSpoilers");

export class SettingsForm extends Form {
  override getSections(): FormSectionElement<unknown>[] {
    return [
      Section(
        {
          id: "reading",
          header: "Reading",
          footer: "Applies to chapters that are opened or downloaded from now on.",
        },
        [
          this.toggle("showNotes", "Show Author's Notes", "Before and after a chapter"),
          this.toggle("showSpoilers", "Show Spoiler Text", "Off replaces it with a short note"),
        ],
      ),
    ];
  }

  private toggle(id: string, title: string, subtitle: string) {
    return ToggleRow(id, {
      title,
      subtitle,
      value: getToggle(id),
      onValueChange: closureSelector(this, id, async (value: boolean) => {
        Application.setState(value, id);
        this.reloadForm();
      }),
    });
  }
}

export class SearchForm extends AdvancedSearchForm {
  private readonly values: SearchMetadata;

  constructor(metadata: SearchMetadata | undefined) {
    super();
    this.values = { ...metadata };
    if (this.values.author) this.values.author = decodeId(this.values.author);
  }

  override getSections(): FormSectionElement<unknown>[] {
    return [
      // The author on a title page fills in this row, which it finds by its ID
      Section("people", [this.input("author", "Author")]),
      Section(
        { id: "tags", header: "Tags", footer: "Tap once to include and twice to exclude." },
        [this.choices("genres", "Genres", GENRES), this.choices("tags", "Tags", TAGS)],
      ),
      Section({ id: "filters", header: "Filters" }, [
        this.single("status", "Status", STATUSES),
        this.single("type", "Type", STORY_TYPES),
        SelectRow("warnings", {
          title: "Must Have Warning",
          layout: "list",
          value: this.values.warnings ?? [],
          items: WARNINGS,
          minItemCount: 0,
          maxItemCount: WARNINGS.length,
          onValueChange: closureSelector(this, "warnings", async (value: string[]) => {
            this.values.warnings = value;
            this.reloadForm();
          }),
        }),
        this.input("minPages", "Minimum Pages"),
        this.input("maxPages", "Maximum Pages"),
        this.input("minRating", "Minimum Rating (0 to 5)"),
        this.input("maxRating", "Maximum Rating (0 to 5)"),
      ]),
    ];
  }

  override getSearchQueryMetadata(): SearchMetadata {
    return this.values;
  }

  private input(
    id: "author" | "minPages" | "maxPages" | "minRating" | "maxRating",
    title: string,
  ) {
    return InputRow(id, {
      title,
      value: this.values[id] ?? "",
      onValueChange: closureSelector(this, id, async (value: string) => {
        this.values[id] = value;
      }),
    });
  }

  private choices(id: "genres" | "tags", title: string, items: { id: string; title: string }[]) {
    return TriStateSelectRow(id, {
      title,
      layout: "flow",
      value: this.values[id] ?? {},
      items,
      allowExclusion: true,
      allowEmptySelection: true,
      onValueChange: closureSelector(this, id, async (value: Choices) => {
        this.values[id] = value;
        this.reloadForm();
      }),
    });
  }

  private single(id: "status" | "type", title: string, items: { id: string; title: string }[]) {
    return SelectRow(id, {
      title,
      layout: "list",
      value: [this.values[id] ?? "ALL"],
      items,
      minItemCount: 1,
      maxItemCount: 1,
      onValueChange: closureSelector(this, id, async (value: string[]) => {
        this.values[id] = value[0];
        this.reloadForm();
      }),
    });
  }
}
