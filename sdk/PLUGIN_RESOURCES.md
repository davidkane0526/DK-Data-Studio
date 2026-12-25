# Desktop plugin resources

A resource is inert text in a Format 2 plugin ZIP. It is not JavaScript, a
command, an executable, a plugin permission or a new required manifest field.
Existing package readers can inspect ZIPs without installing resources.
Plugins may not supply arbitrary CMD, PowerShell, executables, arguments,
installer paths or resource download URLs.

A reviewed derived product may stage a fixed native resource adapter at build
time. Stock Core has no vendor installer and reports an empty resource status
catalog. The derived adapter owns its exact recipe, plugin identity, revision,
platform, asset path, byte size, SHA-256, fixed URL and expected member names
and digests. An executable installer must come from the trusted host source,
not from any plugin or its downloaded data. An invalid embedded asset is not
silently replaced by a download. No resource installer may write, move or
delete measurement data or operate an instrument.

The generic local-main status command returns rows with id, pluginId,
revision, state and detail. The status presentation never grants installer authority.
Product-specific installation instructions belong in the owning product.
