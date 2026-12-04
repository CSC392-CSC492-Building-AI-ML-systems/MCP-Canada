import { useId, useState, type KeyboardEvent } from "react";
import styles from "./workflow.module.css";

type PlaceOption = { id: string; name: string; boundary?: string };

function searchKey(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
}

export function ComparisonPlacePicker({ options, value, onChange, disabled = false }: {
  options: PlaceOption[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const listId = `${id}-options`;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const selected = options.find(option => option.id === value);
  const needle = searchKey(query);
  const matches = options.filter(option => searchKey(option.name).includes(needle));
  const expanded = open && !disabled;
  const activeOption = expanded ? matches[active] : undefined;

  function choose(option: PlaceOption) {
    onChange(option.id);
    setQuery("");
    setOpen(false);
    setActive(-1);
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === "Enter" && expanded && matches.length) {
      event.preventDefault();
      choose(activeOption ?? matches[0]);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? Math.min(active + 1, matches.length - 1)
      : active <= 0 ? matches.length - 1 : active - 1;
    setOpen(true);
    setActive(next);
    requestAnimationFrame(() => document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: "nearest" }));
  }

  return <div className={styles.comparisonPicker}>
    <label htmlFor={id}>Add a place</label>
    <input id={id} type="search" role="combobox" aria-autocomplete="list" aria-expanded={expanded}
      aria-controls={expanded ? listId : undefined}
      aria-activedescendant={activeOption ? `${listId}-${active}` : undefined}
      autoComplete="off" placeholder="Search neighbourhoods" disabled={disabled}
      value={expanded ? query : selected?.name ?? ""}
      onFocus={() => { setQuery(""); setActive(-1); setOpen(true); }}
      onClick={() => { if (!expanded) { setQuery(""); setActive(-1); setOpen(true); } }}
      onBlur={() => { setOpen(false); setActive(-1); }}
      onChange={event => { setQuery(event.target.value); setActive(-1); setOpen(true); }}
      onKeyDown={handleKey} />
    {expanded && <div className={styles.comparisonPickerMenu}>
      <ul id={listId} role="listbox" aria-label="Neighbourhoods">
        {matches.map((option, index) => <li id={`${listId}-${index}`} key={option.id} role="option"
          aria-selected={index === active}
          onMouseDown={event => event.preventDefault()}
          onClick={() => choose(option)}>
          <span>{option.name}</span>{option.boundary && <small>{option.boundary}</small>}
        </li>)}
      </ul>
      {matches.length === 0 && <p role="status">No matching neighbourhoods.</p>}
    </div>}
  </div>;
}
