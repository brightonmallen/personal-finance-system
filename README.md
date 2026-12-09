# personal-finance-system
Case Study of a personal finance system I build for a Databases course at Brigham Young University

Domain Description

This system tracks personal finances across accounts, transactions, budgets, transfers, bills, and savings goals. Accounts belong to a financial institution and an account type. Financial transactions record money activity, such as income or expenses, and may be associated with a merchant. A transaction can be divided into category-based splits. Each split is assigned to one budget, and a budget can be compared with multiple splits in its category over its date range.
Account transfers record money moved between a source account and a destination account. A transfer can also allocate contributions to savings goals. Savings goals store a target amount, target date, and status, while goal contributions record amounts received.
Recurring rules describe repeated financial activity by its expected amount, frequency, category, dates, and relevant account roles. A rule can generate financial transactions or schedule bills. Bills track amounts due and status; merchants can issue bills, and a financial transaction can record a bill payment.
