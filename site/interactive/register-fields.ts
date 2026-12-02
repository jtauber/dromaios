import { hex } from "./hex.js";

/** A register's highlight compares the two snapshots of the last execution boundary. */
export function registerFields<State>(panel: HTMLElement) {
  const numbers = panel.querySelector<HTMLElement>(".lab-registers")!, flags = panel.querySelector<HTMLElement>(".lab-flags")!;
  const fieldsToShow: ((state: State, before?: State) => void)[] = [];
  function field(name: string, read: (state: State) => number, digits: number, flag = false) {
    const cell = document.createElement("span"), label = document.createElement("span"), value = document.createElement("span");
    cell.className = flag ? "lab-cpu-value lab-cpu-flag" : "lab-cpu-value";
    cell.dataset.field = name; label.className = "lab-cpu-label"; label.textContent = name;
    value.className = "lab-cpu-number"; cell.append(label, value); (flag ? flags : numbers).append(cell);
    if (flag) cell.setAttribute("role", "img");
    fieldsToShow.push((state, before) => {
      const now = read(state), changed = before !== undefined && read(before) !== now;
      value.textContent = hex(now, digits);
      cell.title = name + " " + value.textContent + (changed ? " (was " + hex(read(before), digits) + ")" : "");
      cell.classList.toggle("is-changed", changed);
      if (flag) {
        cell.classList.toggle("is-set", now !== 0);
        cell.setAttribute("aria-label", cell.title);
      }
    });
  }
  return { field, show(state: State, before?: State) {
    for (const update of fieldsToShow) update(state, before);
  } };
}
