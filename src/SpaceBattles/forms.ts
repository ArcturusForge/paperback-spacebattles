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

import { DOMAIN, EXTRA_CATEGORIES, type SearchMetadata } from "./models";
import { cookieStorage } from "./network";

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
    const loggedIn = cookieStorage.cookies.some((cookie) => cookie.name === "xf_user");

    return [
      Section(
        {
          id: "account",
          header: "Account",
          footer:
            "Optional. Only needed for searches or threads that SpaceBattles limits to members. Tick “Stay logged in” on the site.",
        },
        [
          LabelRow("status", { title: "Status", value: loggedIn ? "Logged in" : "Not logged in" }),
          loggedIn
            ? ButtonRow("logout", {
                title: "Log Out",
                onSelect: closureSelector(this, "logout", async () => {
                  for (const cookie of cookieStorage.cookies) {
                    if (cookie.name.startsWith("xf_")) cookieStorage.deleteCookie(cookie);
                  }
                  this.reloadForm();
                }),
              })
            : WebViewRow("login", {
                title: "Log In",
                request: { url: `${DOMAIN}/login/`, method: "GET" },
                onComplete: closureSelector(this, "login", async (cookies: Cookie[]) => {
                  for (const cookie of cookies) {
                    if (cookie.domain.includes("spacebattles.com")) cookieStorage.setCookie(cookie);
                  }
                  this.reloadForm();
                }),
                onCancel: closureSelector(this, "loginCancelled", async () => {}),
              }),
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

export class SearchForm extends AdvancedSearchForm {
  private readonly values: SearchMetadata;

  constructor(metadata: SearchMetadata | undefined) {
    super();
    this.values = { ...metadata };
  }

  override getSections(): FormSectionElement<unknown>[] {
    return [
      Section("section", [
        SelectRow("section", {
          title: "Browse",
          layout: "list",
          value: [this.values.section ?? "stories"],
          items: [
            { id: "stories", title: "Stories" },
            { id: "quests", title: "Quests" },
          ],
          minItemCount: 1,
          maxItemCount: 1,
          onValueChange: closureSelector(this, "section", async (value: string[]) => {
            this.values.section = value[0];
            this.reloadForm();
          }),
        }),
      ]),
      Section(
        {
          id: "filters",
          header: "Filters",
          footer:
            "Separate tags with commas. When you also type a title, only Browse, Author and Tags apply.",
        },
        [
          // The author on a title page fills in this row, which it finds by its ID
          this.input("author", "Author"),
          this.input("tags", "Tags"),
          this.input("excludedTags", "Excluded Tags"),
          this.input("minWords", "Minimum Words"),
          this.input("maxWords", "Maximum Words"),
        ],
      ),
    ];
  }

  override getSearchQueryMetadata(): SearchMetadata {
    return this.values;
  }

  private input(id: "author" | "tags" | "excludedTags" | "minWords" | "maxWords", title: string) {
    return InputRow(id, {
      title,
      value: this.values[id] ?? "",
      onValueChange: closureSelector(this, id, async (value: string) => {
        this.values[id] = value;
      }),
    });
  }
}
