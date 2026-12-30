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
import { fromAuthorId } from "../site";
import { EXTRA_CATEGORIES, getXenForoSite, type SearchMetadata } from "./models";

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
    if (this.values.author) this.values.author = fromAuthorId(this.values.author);
  }

  override getSections(): FormSectionElement<unknown>[] {
    const { forums, extendedFilters } = getXenForoSite();

    return [
      Section("section", [
        SelectRow("section", {
          title: "Browse",
          layout: "list",
          value: [this.values.section ?? forums[0].id],
          items: forums.map(({ id, title }) => ({ id, title })),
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
          footer: extendedFilters
            ? "Separate tags with commas. When you also type a title, only Browse, Author and Tags apply."
            : "Separate tags with commas.",
        },
        [
          // The author on a title page fills in this row, which it finds by its ID
          this.input("author", "Author"),
          this.input("tags", "Tags"),
          ...(extendedFilters
            ? [
                this.input("excludedTags", "Excluded Tags"),
                this.input("minWords", "Minimum Words"),
                this.input("maxWords", "Maximum Words"),
              ]
            : []),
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
