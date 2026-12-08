import type { Edge } from "../engine/types";
import { JukeboxViz, type AnchorEditState } from "./JukeboxViz";

export class JukeboxController {
  private readonly viz: JukeboxViz;

  constructor(vizLayer: HTMLElement) {
    this.viz = new JukeboxViz(vizLayer);
  }

  getCount() {
    return this.viz.getCount();
  }

  setActiveIndex(index: number) {
    this.viz.setActiveIndex(index);
  }

  setVisible(visible: boolean) {
    this.viz.setVisible(visible);
  }

  setData(data: Parameters<JukeboxViz["setData"]>[0]) {
    this.viz.setData(data);
  }

  setAnchorHighlightEnabled(enabled: boolean) {
    this.viz.setAnchorHighlightEnabled(enabled);
  }

  refresh() {
    this.viz.refresh();
  }

  resizeNow() {
    this.viz.resizeNow();
  }

  resizeActive() {
    this.viz.resizeActive();
  }

  update(index: number, animate: boolean, previousIndex: number | null) {
    this.viz.update(index, animate, previousIndex);
  }

  setUpcomingJump(from: number | null, to: number | null) {
    this.viz.setUpcomingJump(from, to);
  }

  reset() {
    this.viz.reset();
  }

  destroy() {
    this.viz.destroy();
  }

  setOnSelect(handler: (index: number) => void) {
    this.viz.setOnSelect(handler);
  }

  setOnEdgeSelect(handler: (edge: Edge | null) => void) {
    this.viz.setOnEdgeSelect(handler);
  }

  setSelectedEdge(edge: Edge | null) {
    this.viz.setSelectedEdge(edge);
  }

  setSelectedEdgeActive(edge: Edge | null) {
    this.viz.setSelectedEdgeActive(edge);
  }

  setAnchorEdit(state: AnchorEditState | null) {
    this.viz.setAnchorEdit(state);
  }

  setOnAnchorEditChange(handler: (state: AnchorEditState) => void) {
    this.viz.setOnAnchorEditChange(handler);
  }

  setOnAnchorEditCommit(handler: (state: AnchorEditState) => void) {
    this.viz.setOnAnchorEditCommit(handler);
  }
}
