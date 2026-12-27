import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";

export default class RetainingReporter implements Reporter {
  onTestEnd(test: TestCase, result: TestResult) {
    const location = result.error?.location;
    const line = location ? ` (line ${location.line})` : "";
    const error = result.error?.message ?? "";
    const status = /Authenticator confirmation returned HTTP (\d{3})\./.exec(
      error,
    )?.[1];
    const reason = status
      ? ` [authenticator confirmation HTTP ${status}]`
      : error.includes("strict mode violation")
        ? " [ambiguous locator]"
        : /\btimeout\b/i.test(error)
          ? " [timeout]"
          : "";
    process.stdout.write(`${result.status} ${test.title}${line}${reason}\n`);
  }

  onError() {
    process.stderr.write("Retaining browser runner or fixture error.\n");
  }

  onEnd(result: FullResult) {
    process.stdout.write(`Retaining browser result: ${result.status}\n`);
  }

  printsToStdio() {
    return true;
  }
}
