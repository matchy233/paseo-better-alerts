// Placeholder without UI: answers the helper protocol so the driver can run. Run by `osascript -l JavaScript`.
ObjC.import("Foundation");

function emit(event) {
  const line = $.NSString.alloc.initWithUTF8String(JSON.stringify(event) + "\n");
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(line.dataUsingEncoding($.NSUTF8StringEncoding));
}

function reply(command) {
  if (command.type === "capture") emit({ type: "captured", token: command.token, hwnd: "paseo-app" });
  if (command.type === "show") emit({ type: "shown", key: command.key });
  if (command.type === "dismiss") emit({ type: "dismissed", key: command.key, reason: "dismissed" });
}

function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  const buffer = $.NSMutableData.data;
  emit({ type: "ready" });
  for (;;) {
    const chunk = input.availableData;
    if (Number(chunk.length) === 0) return;
    buffer.appendData(chunk);
    const text = $.NSString.alloc.initWithDataEncoding(buffer, $.NSUTF8StringEncoding).js;
    if (text === undefined || !text.endsWith("\n")) continue;
    buffer.setLength(0);
    for (const line of text.split("\n").filter(Boolean)) {
      const command = JSON.parse(line);
      if (command.type === "shutdown") return;
      reply(command);
    }
  }
}
