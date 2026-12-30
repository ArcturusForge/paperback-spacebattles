import {
  AdvancedSearchForm,
  ButtonRow,
  closureSelector,
  Form,
  InputRow,
  LabelRow,
  Section,
  SelectRow,
  ToggleRow,
  WebViewRow,
  type Cookie,
  type FormSectionElement,
} from "@paperback/types";

import { cookieStorage } from "../network";
import { decodeId, encodeId } from "../site";
import { getLoadCovers, setLoadCovers } from "./covers";
import { AUTHOR, findTags, type FilterControl, type FilterForm } from "./filters";
import { EXTRA_CATEGORIES, getXenForoSite, RATINGS, type SearchMetadata } from "./models";

export function isLoggedIn(): boolean {
  const name = `${getXenForoSite().cookiePrefix}user`;
  return cookieStorage.cookies.some((cookie) => cookie.name === name);
}

export function getExtraCategories(): string[] {
  return (Application.getState("extraCategories") as string[] | undefined) ?? [];
}

export function setExtraCategories(value: string[]): void {
  Application.setState(value, "extraCategories");
}

export function getShowSpoilers(): boolean {
  return (Application.getState("showSpoilers") as boolean | undefined) ?? true;
}

export function setShowSpoilers(value: boolean): void {
  Application.setState(value, "showSpoilers");
}

export class SettingsForm extends Form {
  override getSections(): FormSectionElement<unknown>[] {
    const { name, domain, cookiePrefix, forums } = getXenForoSite();
    const loggedIn = isLoggedIn();
    const host = domain.split(".").slice(-2).join(".");
    const members = forums.filter(({ membersOnly }) => membersOnly).map(({ title }) => title);

    return [
      Section(
        {
          id: "account",
          header: "Account",
          footer:
            members.length > 0
              ? `Needed for ${members.join(" and ")}, which ${name} only shows to members. Tick “Stay logged in” on the site.`
              : `Optional. Only needed for searches or threads that ${name} limits to members. Tick “Stay logged in” on the site.`,
        },
        [
          LabelRow("status", { title: "Status", value: loggedIn ? "Logged in" : "Not logged in" }),
          loggedIn
            ? ButtonRow("logout", {
                title: "Log Out",
                onSelect: closureSelector(this, "logout", async () => {
                  for (const cookie of cookieStorage.cookies) {
                    if (cookie.name.startsWith(cookiePrefix)) cookieStorage.deleteCookie(cookie);
                  }
                  this.reloadForm();
                }),
              })
            : WebViewRow("login", {
                title: "Log In",
                request: { url: `${domain}/login/`, method: "GET" },
                onComplete: closureSelector(this, "login", async (cookies: Cookie[]) => {
                  for (const cookie of cookies) {
                    if (cookie.domain.endsWith(host)) cookieStorage.setCookie(cookie);
                  }
                  this.reloadForm();
                }),
                onCancel: closureSelector(this, "loginCancelled", async () => {}),
              }),
        ],
      ),
      Section(
        {
          id: "browsing",
          header: "Browsing",
          footer:
            "Lists on the site only have the author's picture. Covers are loaded from each story's page as you scroll, so they take a moment the first time.",
        },
        [
          ToggleRow("loadCovers", {
            title: "Show Covers in Lists",
            value: getLoadCovers(),
            onValueChange: closureSelector(this, "loadCovers", async (value: boolean) => {
              setLoadCovers(value);
              this.reloadForm();
            }),
          }),
          ...(members.length > 0
            ? [
                SelectRow("ratings", {
                  title: "Default Content Rating",
                  layout: "list",
                  value: getDefaultRatings(),
                  items: RATINGS,
                  minItemCount: 1,
                  maxItemCount: RATINGS.length,
                  onValueChange: closureSelector(this, "ratings", async (value: string[]) => {
                    Application.setState(value, "ratings");
                    this.reloadForm();
                  }),
                }),
              ]
            : []),
        ],
      ),
      Section(
        {
          id: "reading",
          header: "Reading",
          footer:
            "Sidestories and other extras open from a story's page, under “Also in this thread”. Pick any here to also list them after the main story. Refresh a title to apply a change.",
        },
        [
          SelectRow("extraCategories", {
            title: "Merge Into Chapter List",
            layout: "list",
            value: getExtraCategories(),
            items: EXTRA_CATEGORIES,
            minItemCount: 0,
            maxItemCount: EXTRA_CATEGORIES.length,
            onValueChange: closureSelector(this, "extraCategories", async (value: string[]) => {
              setExtraCategories(value);
              this.reloadForm();
            }),
          }),
          ToggleRow("showSpoilers", {
            title: "Show Spoiler Text",
            subtitle: "Off replaces spoiler boxes with a short note",
            value: getShowSpoilers(),
            onValueChange: closureSelector(this, "showSpoilers", async (value: boolean) => {
              setShowSpoilers(value);
              this.reloadForm();
            }),
          }),
        ],
      ),
    ];
  }
}

export function getDefaultRatings(): string[] {
  return (Application.getState("ratings") as string[] | undefined) ?? ["sfw"];
}

export class SearchForm extends AdvancedSearchForm {
  private readonly values: SearchMetadata;

  constructor(
    metadata: SearchMetadata | undefined,
    private filters: FilterForm,
    private readonly loadFilters: (values: SearchMetadata) => Promise<FilterForm>,
  ) {
    super();
    this.values = { ...metadata, filters: { ...metadata?.filters } };
    if (this.values.author) this.values.author = decodeId(this.values.author);
  }

  override getSections(): FormSectionElement<unknown>[] {
    const { forums, name } = getXenForoSite();
    const sections = [...new Set(forums.map(({ section }) => section))];
    const hasRatings = forums.some(({ rating }) => rating);

    return [
      Section(
        {
          id: "section",
          footer:
            hasRatings && !isLoggedIn()
              ? `${name} only shows NSFW to members. Log in from this extension's settings first.`
              : undefined,
        },
        [
          SelectRow("section", {
            title: "Browse",
            layout: "list",
            value: [this.values.section ?? sections[0] ?? ""],
            items: sections.map((id) => ({ id, title: id === "quests" ? "Quests" : "Stories" })),
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: closureSelector(this, "section", async (value: string[]) => {
              this.values.section = value[0];
              await this.changeForum();
            }),
          }),
          ...(hasRatings
            ? [
                SelectRow("ratings", {
                  title: "Content Rating",
                  layout: "list",
                  value: this.values.ratings ?? getDefaultRatings(),
                  items: RATINGS,
                  minItemCount: 1,
                  maxItemCount: RATINGS.length,
                  onValueChange: closureSelector(this, "ratings", async (value: string[]) => {
                    this.values.ratings = value;
                    await this.changeForum();
                  }),
                }),
              ]
            : []),
        ],
      ),
      Section(
        {
          id: "filters",
          header: "Filters",
          footer: `Separate tags with commas. When you also type a title, filters that the search of ${name} doesn't have are left out.`,
        },
        this.filters.controls.map((control) => this.getRow(control)),
      ),
    ];
  }

  override getSearchQueryMetadata(): SearchMetadata {
    return this.values;
  }

  // Forums can have different filters. Choices that the new forum doesn't have are dropped.
  private async changeForum(): Promise<void> {
    this.filters = await this.loadFilters(this.values);
    const chosen = this.values.filters ?? {};
    this.values.filters = Object.fromEntries(
      Object.entries(chosen).filter(([name, values]) => {
        const control = this.filters.controls.find((other) => other.name === name);
        return (
          control &&
          (control.options.length === 0 ||
            values.every((value) => control.options.some((option) => option.value === value)))
        );
      }),
    );
    this.reloadForm();
  }

  private getRow(control: FilterControl) {
    const { name, label, type, options, values } = control;

    if (name === AUTHOR || control === findTags(this.filters)) {
      const key = name === AUTHOR ? "author" : "tags";
      // The author on a title page fills in the row with this ID
      return InputRow(key, {
        title: name === AUTHOR ? "Author" : label,
        value: this.values[key] ?? "",
        onValueChange: closureSelector(this, key, async (value: string) => {
          this.values[key] = value;
        }),
      });
    }

    const id = encodeId(`filter-${name}`);
    const current = this.values.filters?.[name] ?? values;
    const change = (value: string[]): void => {
      this.values.filters = { ...this.values.filters, [name]: value };
    };

    if (type === "toggle") {
      return ToggleRow(id, {
        title: label,
        value: current.length > 0,
        onValueChange: closureSelector(this, id, async (value: boolean) => {
          change(value ? [options[0]?.value ?? "1"] : []);
          this.reloadForm();
        }),
      });
    }

    if (type === "single" || type === "multiple") {
      // An option for "any" has no value, which can't be an ID
      const toOptionId = (value: string): string => encodeId(`=${value}`);
      return SelectRow(id, {
        title: label,
        layout: "list",
        value: current.map(toOptionId),
        items: options.map(({ value, title }) => ({ id: toOptionId(value), title })),
        minItemCount: type === "single" ? 1 : 0,
        maxItemCount: type === "single" ? 1 : options.length,
        onValueChange: closureSelector(this, id, async (value: string[]) => {
          change(
            options.map((option) => option.value).filter((v) => value.includes(toOptionId(v))),
          );
          this.reloadForm();
        }),
      });
    }

    return InputRow(id, {
      title: label,
      value: current.join(", "),
      onValueChange: closureSelector(this, id, async (value: string) => {
        change(value.trim() ? [value.trim()] : []);
      }),
    });
  }
}
