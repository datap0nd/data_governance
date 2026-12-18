/* Flow setup belongs to Edit Flow; the recorder only edits actions. */
window.FlowRecordings = (() => {
    const open = (flowId, settings=null) => {
        if (settings) window._flowBuilderDrafts?.set(flowId, {...settings});
        return window.RecordedFlowEditor.open(flowId, settings);
    };
    return {open};
})();
