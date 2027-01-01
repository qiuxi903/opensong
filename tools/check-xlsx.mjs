import XLSX from "xlsx";
import { parseWorkbook, rowsToTsv } from "../src/main/xlsx.js";
const wb = XLSX.utils.book_new();
const ws = XLSX.utils.aoa_to_sheet([["姓名","班级","分数"],["张三","一班","95"],["李四","二班",88]]);
XLSX.utils.book_append_sheet(wb, ws, "成绩");
const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
const parsed = parseWorkbook(buf);
console.log(JSON.stringify({ sheets: parsed.sheets.length, name: parsed.sheets[0].name, rows: parsed.sheets[0].rows, tsv: rowsToTsv(parsed.sheets[0].rows).split("\n")[0] }));
