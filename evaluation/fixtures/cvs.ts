import jobs from "./jobs.json";

const profiles = jobs as [string, string, string, string[]][];
export const fixtures = profiles.flatMap(
  ([role, jobTitle, jobDescription, jobTags], index) =>
    ["matched", "missing", "unrelated", "junior", "long"].map((kind) => {
      const [cvRole, title, task, skills] =
        profiles[kind === "unrelated" ? (index + 3) % profiles.length : index];
      const expected = kind === "missing" ? skills.slice(0, 2) : skills;
      const junior = kind === "junior";
      const years = junior ? "Intern 2025" : "Senior 2020 - 2025";
      const work =
        kind === "long"
          ? Array.from(
              { length: 41 },
              (_, i) =>
                "Milestone " +
                (i + 1) +
                " — Collaborated with the product team to review acceptance criteria and improve release quality.",
            ).join("\n")
          : "";
      const cvText = [
        title,
        "Demo " + index + " | cv" + index + "@example.invalid",
        index % 2 ? "Kinh nghiệm làm việc" : "Work experience",
        years + " | " + task,
        index % 2
          ? "Dự án\nPhối hợp nhóm để giảm 20% thời gian xử lý."
          : "Projects\nImproved processing times by 20% through teamwork.",
        work,
        index % 2
          ? "Học vấn\nĐại học Công nghệ"
          : "Education\nUniversity of Technology",
        index % 2 ? "Kỹ năng" : "Technical skills",
        expected.join(", "),
      ].join("\n");
      return {
        id: role + "-" + kind,
        role,
        cvRole,
        expected,
        kind,
        input: { cvText, jobTitle, jobDescription, jobTags },
      };
    }),
);
