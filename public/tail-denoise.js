// Older canvas drafts stored a generated tail frame under this fixed node ID.
export function isTailDenoiseNode(node) {
  return node?.type === "image" && node.id === "tail-denoise-" + node.home;
}

export function matchesTailDenoiseSource(image, source) {
  return Boolean(source && image?.sourceArtifact
    && image.sourceArtifact.artifactId === source.artifactId
    && image.sourceArtifact.revision === source.revision
    && image.sourceArtifact.contentDigest === source.contentDigest);
}
