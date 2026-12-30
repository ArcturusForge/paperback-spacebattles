import {
  AdvancedSearchForm,
  closureSelector,
  Form,
  InputRow,
  Section,
  SelectRow,
  ToggleRow,
  type FormSectionElement,
} from "@paperback/types";

import { decodeId } from "../shared/site";
import { INPUT_STYLES, INTERACTIONS, LENGTHS, RATINGS, STATUSES, type SearchMetadata } from "./models";

const getToggle = (id: string): boolean => (Application.getState(id) as boolean | undefined) ?? true;

// These were switches before, and one that was turned off stays off
const getInputStyle = (id: string, oldSwitch: string): string =>
  (Application.getState(id) as string | undefined) ?? (getToggle(oldSwitch) ? "compact" : "hidden");

export const getVoteStyle = (): string => getInputStyle("voteStyle", "showVotes");
export const getReaderPostStyle = (): string => getInputStyle("readerPostStyle", "showReaderPosts");
export const getSplitUpdates = (): boolean => getToggle("splitUpdates");
export const getShowSpoilers = (): boolean => getToggle("showSpoilers");

export function getRatings(): string[] {
  return (Application.getState("ratings") as string[] | undefined) ?? ["teen", "mature"];
}

export class SettingsForm extends Form {
  override getSections(): FormSectionElement<unknown>[] {
    return [
      Section(
        {
          id: "browsing",
          header: "Browsing",
          footer:
            "Which stories are listed. A search can choose its own ratings.",
        },
        [
          SelectRow("ratings", {
            title: "Content Ratings",
            layout: "list",
            value: getRatings(),
            items: RATINGS,
            minItemCount: 1,
            maxItemCount: RATINGS.length,
            onValueChange: closureSelector(this, "ratings", async (value: string[]) => {
              Application.setState(value, "ratings");
              this.reloadForm();
            }),
          }),
        ],
      ),
      Section(
        {
          id: "updates",
          header: "Updates",
          footer:
            "The newest chapter of a story keeps growing until the author starts another one. With this on, text that is added after you opened it is listed as a new entry, so that you don't miss it.",
        },
        [this.toggle("splitUpdates", "List New Text Separately", "For the newest chapter of a story")],
      ),
      Section(
        {
          id: "reading",
          header: "Reading",
          footer:
            "Compact is one line with the winning option, or the rolls and the number of posts. Applies to chapters that are opened or downloaded from now on.",
        },
        [
          this.inputStyle("voteStyle", "Votes", getVoteStyle()),
          this.inputStyle("readerPostStyle", "Reader Posts and Dice", getReaderPostStyle()),
          this.toggle("showSpoilers", "Show Spoiler Text", "Off replaces it with a short note"),
        ],
      ),
    ];
  }

  private inputStyle(id: string, title: string, value: string) {
    return SelectRow(id, {
      title,
      layout: "list",
      value: [value],
      items: INPUT_STYLES,
      minItemCount: 1,
      maxItemCount: 1,
      onValueChange: closureSelector(this, id, async (values: string[]) => {
        Application.setState(values[0] ?? "compact", id);
        this.reloadForm();
      }),
    });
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
      Section(
        {
          id: "author",
          footer: "An exact username, including capitals. Length doesn't apply to it.",
        },
        [
          // The author on a title page fills in this row, which it finds by its ID
          InputRow("author", {
            title: "Author",
            value: this.values.author ?? "",
            onValueChange: closureSelector(this, "author", async (value: string) => {
              this.values.author = value;
            }),
          }),
        ],
      ),
      Section({ id: "filters", header: "Filters" }, [
        SelectRow("ratings", {
          title: "Content Ratings",
          layout: "list",
          value: this.values.ratings ?? getRatings(),
          items: RATINGS,
          minItemCount: 1,
          maxItemCount: RATINGS.length,
          onValueChange: closureSelector(this, "ratings", async (value: string[]) => {
            this.values.ratings = value;
            this.reloadForm();
          }),
        }),
        SelectRow("statuses", {
          title: "Status",
          layout: "list",
          value: this.values.statuses ?? STATUSES.map(({ id }) => id),
          items: STATUSES,
          minItemCount: 1,
          maxItemCount: STATUSES.length,
          onValueChange: closureSelector(this, "statuses", async (value: string[]) => {
            this.values.statuses = value;
            this.reloadForm();
          }),
        }),
        SelectRow("interactions", {
          title: "Reader Input",
          layout: "list",
          value: this.values.interactions ?? INTERACTIONS.map(({ id }) => id),
          items: INTERACTIONS,
          minItemCount: 1,
          maxItemCount: INTERACTIONS.length,
          onValueChange: closureSelector(this, "interactions", async (value: string[]) => {
            this.values.interactions = value;
            this.reloadForm();
          }),
        }),
        SelectRow("length", {
          title: "Length",
          layout: "list",
          value: [this.values.length ?? "Any"],
          items: LENGTHS,
          minItemCount: 1,
          maxItemCount: 1,
          onValueChange: closureSelector(this, "length", async (value: string[]) => {
            this.values.length = value[0];
            this.reloadForm();
          }),
        }),
      ]),
    ];
  }

  override getSearchQueryMetadata(): SearchMetadata {
    return this.values;
  }
}
